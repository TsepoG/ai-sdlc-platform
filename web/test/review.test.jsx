// @ts-check
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BRIEF_RUN, EMPTY_INBOX, fakeApi, INITIATIVE, OWNER, renderApp } from './render.jsx';

const HASH = 'ab'.repeat(32);
const QUESTION = {
  id: 'q-1',
  versionId: 'v-2',
  artifactId: 'a-1',
  text: 'Which markets?',
  blocking: true,
  status: 'open',
  answer: null,
};

/**
 * Show the Initiative with one Brief run, signed in as someone.
 * @param {object} run Overrides for the Brief run.
 * @param {Record<string, import('./render.jsx').FakeResponse | ((body: unknown) => import('./render.jsx').FakeResponse)>} [more]
 *   More answers.
 * @param {object} [me] Who is signed in.
 * @returns {Promise<{ calls: ReturnType<typeof fakeApi>, run: ReturnType<typeof within> }>}
 *   Calls made and the run's section.
 */
async function showRun(run, more = {}, me = OWNER) {
  const calls = fakeApi({
    'GET /me': { body: me },
    'GET /initiatives/i-1': { body: { ...INITIATIVE, stageRuns: [{ ...BRIEF_RUN, ...run }] } },
    ...more,
  });
  renderApp('/initiatives/i-1');
  return {
    calls,
    run: within(await screen.findByRole('region', { name: 'brief attempt 1' })),
  };
}

/**
 * How many times the Initiative was loaded.
 * @param {ReturnType<typeof fakeApi>} calls Calls made.
 * @returns {number} Loads.
 */
function loads(calls) {
  return calls.filter((call) => call.method === 'GET' && call.path === '/initiatives/i-1').length;
}

const DENIED = {
  'version.save': false,
  'package.submit': false,
  'agent.rerun': false,
  'question.answer': false,
};

describe('open questions', () => {
  it('answers an open question and reloads', async () => {
    const { calls, run } = await showRun(
      { questions: [QUESTION] },
      { 'POST /open-questions/q-1/answer': { body: { ...QUESTION, status: 'answered' } } },
    );

    expect(run.getByText('(blocking)')).toBeTruthy();
    await userEvent.type(run.getByLabelText('Your answer'), 'South Africa.');
    await userEvent.click(run.getByRole('button', { name: 'Answer' }));

    await screen.findByRole('region', { name: 'brief attempt 1' });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      answer: 'South Africa.',
    });
    expect(loads(calls)).toBe(2);
  });

  it('shows answers, and no form to people who may not answer', async () => {
    const answered = { ...QUESTION, id: 'q-2', status: 'answered', answer: 'Everywhere.' };
    const { run } = await showRun({ questions: [QUESTION, answered], allowed: DENIED });

    expect(run.getByText('Answer: Everywhere.')).toBeTruthy();
    expect(run.queryByLabelText('Your answer')).toBeNull();
  });

  it('shows the server’s refusal', async () => {
    const { run } = await showRun(
      { questions: [QUESTION] },
      {
        'POST /open-questions/q-1/answer': {
          status: 403,
          body: { error: { code: 'NOT_AUTHORISED', message: 'Your roles do not allow this.' } },
        },
      },
    );

    await userEvent.type(run.getByLabelText('Your answer'), 'x');
    await userEvent.click(run.getByRole('button', { name: 'Answer' }));

    expect((await run.findByRole('alert')).textContent).toBe('Your roles do not allow this.');
  });
});

describe('questions for requirements analysis', () => {
  it('lists them collapsed, apart from the open questions and without an answer box', async () => {
    const deferred = { ...QUESTION, id: 'q-3', text: 'When do links expire?', blocking: false };
    const { run } = await showRun({ questions: [{ ...deferred, status: 'deferred' }] });

    const summary = run.getByText('For requirements analysis (1)');
    expect(summary.closest('details')?.hasAttribute('open')).toBe(false);
    expect(run.getByText('When do links expire?').closest('details')).toBe(
      summary.closest('details'),
    );
    expect(run.queryByRole('heading', { name: 'Open questions' })).toBeNull();
    expect(run.queryByLabelText('Your answer')).toBeNull();
  });
});

describe('readiness', () => {
  const ANSWERED = { ...QUESTION, id: 'q-2', status: 'answered', answer: 'Yes.' };
  const MINOR = { ...QUESTION, id: 'q-3', blocking: false };
  const READY = 'Ready for approval: no blocking questions are open.';

  it.each([
    ['no question is open', [], READY],
    ['only non-blocking or answered ones are left', [ANSWERED, MINOR], READY],
    ['one blocks', [QUESTION, MINOR], 'Not ready: 1 blocking question.'],
    ['two block', [QUESTION, { ...QUESTION, id: 'q-4' }], 'Not ready: 2 blocking questions.'],
  ])('when %s', async (_name, questions, text) => {
    const { run } = await showRun({ questions });

    expect(run.getByText(text)).toBeTruthy();
  });

  it.each([
    ['the stage run is over', { state: 'approved' }],
    ['nothing is drafted yet', { artifacts: [BRIEF_RUN.artifacts[0], BRIEF_RUN.artifacts[2]] }],
    ['the agent is queued', { agent: { status: 'queued', latestRun: null } }],
    ['the agent is drafting', { agent: { status: 'running', latestRun: null } }],
  ])('is hidden when %s', async (_name, run) => {
    const shown = await showRun(run);

    expect(shown.run.queryByText(/^(Ready|Not ready)/)).toBeNull();
  });
});

describe('submit for review', () => {
  it('ticks the stage outputs, leaves other artifacts to choose, and shows the package hash', async () => {
    const { calls, run } = await showRun(
      { packages: [], gates: [] },
      { 'POST /stage-runs/r-1/packages': { status: 201, body: { packageHash: HASH } } },
    );
    const form = within(run.getByRole('form', { name: 'Submit for review' }));

    expect(form.getByLabelText(/NFRs, version 2/).matches(':checked')).toBe(true);
    expect(form.getByLabelText(/Request, version 1/).matches(':checked')).toBe(false);
    expect(form.queryByLabelText(/Epics/)).toBeNull();

    await userEvent.click(form.getByLabelText(/Request, version 1/));
    await userEvent.click(form.getByRole('button', { name: 'Submit for review' }));

    expect((await form.findByText(/Submitted/)).textContent).toBe(
      `Submitted. Package hash ${HASH}`,
    );
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      versionIds: ['v-0', 'v-2'],
    });
  });

  it.each([
    ['the person may not submit', { allowed: DENIED }],
    ['the stage run is over', { state: 'approved' }],
    ['nothing is drafted yet', { artifacts: [{ ...BRIEF_RUN.artifacts[2] }] }],
  ])('is hidden when %s', async (_, run) => {
    const shown = await showRun(run);

    expect(shown.run.queryByRole('form', { name: 'Submit for review' })).toBeNull();
  });
});

describe('deciding a gate', () => {
  it('approves the package on screen, sending its hash', async () => {
    const { calls, run } = await showRun(
      {},
      { 'POST /gate-runs/g-1/decisions': { status: 201, body: { outcome: 'approve' } } },
    );
    const form = within(run.getByRole('form', { name: 'Decide for product-owner' }));

    expect(form.getByText(HASH)).toBeTruthy();
    await userEvent.click(form.getByRole('button', { name: 'Decide' }));

    await screen.findByRole('region', { name: 'brief attempt 1' });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      outcome: 'approve',
      packageHash: HASH,
    });
    expect(loads(calls)).toBe(2);
  });

  it('needs feedback to request changes, and sends it', async () => {
    const { calls, run } = await showRun(
      {},
      { 'POST /gate-runs/g-1/decisions': { status: 201, body: {} } },
    );
    const form = within(run.getByRole('form', { name: 'Decide for product-owner' }));

    expect(form.getByLabelText('Feedback (optional)').hasAttribute('required')).toBe(false);
    await userEvent.click(form.getByLabelText('Request changes'));
    expect(form.getByLabelText('Feedback').hasAttribute('required')).toBe(true);
    await userEvent.type(form.getByLabelText('Feedback'), 'Add markets.');
    await userEvent.click(form.getByRole('button', { name: 'Decide' }));

    await screen.findByRole('region', { name: 'brief attempt 1' });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      outcome: 'request_changes',
      packageHash: HASH,
      feedback: 'Add markets.',
    });
  });

  it.each([
    ['STALE_PACKAGE', /package changed after you opened it/],
    ['GATE_NOT_OPEN', /gate is no longer open/],
    ['OTHER_CONFLICT', /^Server says no\.$/],
  ])('explains a %s conflict and reloads', async (code, message) => {
    const { calls, run } = await showRun(
      {},
      {
        'POST /gate-runs/g-1/decisions': {
          status: 409,
          body: { error: { code, message: 'Server says no.' } },
        },
      },
    );

    await userEvent.click(run.getByLabelText('Reject (cancels the Initiative)'));
    await userEvent.click(run.getByRole('button', { name: 'Decide' }));

    expect((await run.findByRole('alert')).textContent).toMatch(message);
    expect(loads(calls)).toBe(2);
  });

  it('keeps the conflict on screen when the reload closes the gate', async () => {
    let loaded = 0;
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      // The first load shows the gate open; after the refusal, someone else has decided it.
      'GET /initiatives/i-1': () => {
        loaded += 1;
        const gates = BRIEF_RUN.gates.map((gate) =>
          loaded === 1 ? gate : { ...gate, state: 'decided' },
        );
        return { body: { ...INITIATIVE, stageRuns: [{ ...BRIEF_RUN, gates }] } };
      },
      'POST /gate-runs/g-1/decisions': {
        status: 409,
        body: { error: { code: 'GATE_NOT_OPEN', message: 'Server says no.' } },
      },
    });
    renderApp('/initiatives/i-1');
    const run = within(await screen.findByRole('region', { name: 'brief attempt 1' }));

    await userEvent.click(run.getByRole('button', { name: 'Decide' }));

    expect((await run.findByRole('alert')).textContent).toMatch(/gate is no longer open/);
    await waitFor(() => expect(run.queryByRole('form', { name: /Decide/ })).toBeNull());
    expect(run.getAllByRole('alert')).toHaveLength(1);
    expect(loads(calls)).toBe(2);
  });

  it('shows a refusal without reloading', async () => {
    const { calls, run } = await showRun(
      {},
      {
        'POST /gate-runs/g-1/decisions': {
          status: 403,
          body: { error: { code: 'NOT_AUTHORISED', message: 'Not your gate.' } },
        },
      },
    );

    await userEvent.click(run.getByRole('button', { name: 'Decide' }));

    expect((await run.findByRole('alert')).textContent).toBe('Not your gate.');
    expect(loads(calls)).toBe(1);
  });

  it('is offered only to people with the gate’s approver role, on open gates', async () => {
    const contributor = { ...OWNER, roles: ['contributor'] };
    const first = await showRun({}, {}, contributor);

    expect(first.run.queryByRole('form', { name: /Decide/ })).toBeNull();
  });

  it('is not offered on a decided gate', async () => {
    const { run } = await showRun({ gates: [{ ...BRIEF_RUN.gates[0], state: 'decided' }] });

    expect(run.queryByRole('form', { name: /Decide/ })).toBeNull();
  });
});

describe('re-running the agent', () => {
  it.each(['paused', 'failed'])('re-runs an agent that %s', async (status) => {
    const { calls, run } = await showRun(
      { agent: { status, latestRun: null } },
      { 'POST /stage-runs/r-1/agent-runs': { status: 202, body: {} } },
    );

    await userEvent.click(run.getByRole('button', { name: 'Re-run the agent' }));

    await screen.findByRole('region', { name: 'brief attempt 1' });
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual([
      '/stage-runs/r-1/agent-runs',
    ]);
  });

  it.each([
    ['the agent succeeded', { agent: { status: 'succeeded', latestRun: null } }],
    ['the agent was never asked', { agent: null }],
    [
      'the person may not re-run it',
      { agent: { status: 'paused', latestRun: null }, allowed: DENIED },
    ],
  ])('is not offered when %s', async (_, run) => {
    const shown = await showRun(run);

    expect(shown.run.queryByRole('button', { name: 'Re-run the agent' })).toBeNull();
  });
});

describe('the New request link', () => {
  it.each([
    [true, 1],
    [false, 0],
  ])('shows when creating is allowed: %s', async (allowed, count) => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /me/inbox': { body: EMPTY_INBOX },
      'GET /me/permissions': { body: { 'initiative.create': allowed } },
    });
    renderApp('/');

    await screen.findByRole('heading', { name: 'Inbox' });
    if (allowed) {
      await screen.findByRole('link', { name: 'New request' });
    }

    expect(screen.queryAllByRole('link', { name: 'New request' })).toHaveLength(count);
  });
});
