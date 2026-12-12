// @ts-check
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { EMPTY_INBOX, fakeApi, INITIATIVE, OWNER, renderApp } from './render.jsx';

const ITEM = {
  id: 'i-1',
  key: 'INI-0001',
  title: 'Synthetic',
  status: 'active',
  currentStageKey: 'brief',
  currentStep: { key: 'draft-brief', type: 'work', state: 'running' },
  updatedAt: '2026-12-01T10:00:00.000Z',
};

describe('inbox', () => {
  it('lists gates, blocking questions and paused agent drafts, each linking to its Initiative', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /me/inbox': {
        body: {
          gates: [
            {
              gateRunId: 'g-1',
              initiativeId: 'i-1',
              initiativeKey: 'INI-0001',
              title: 'Synthetic',
              stageKey: 'brief',
              approverRole: 'product-owner',
              dueAt: '2026-12-03T10:00:00.000Z',
            },
            {
              gateRunId: 'g-2',
              initiativeId: 'i-2',
              initiativeKey: 'INI-0002',
              title: 'Undated',
              stageKey: 'brief',
              approverRole: 'product-owner',
              dueAt: null,
            },
          ],
          questions: [
            {
              questionId: 'q-1',
              text: 'Which markets?',
              initiativeId: 'i-1',
              initiativeKey: 'INI-0001',
              title: 'Synthetic',
            },
          ],
          pausedSteps: [
            {
              stepRunId: 's-1',
              initiativeId: 'i-3',
              initiativeKey: 'INI-0003',
              title: 'Stuck',
              stageKey: 'brief',
            },
          ],
        },
      },
    });
    renderApp('/');

    const approvals = await screen.findByRole('heading', { name: 'Waiting for my approval' });
    const gates = within(/** @type {HTMLElement} */ (approvals.parentElement));

    expect(gates.getByRole('link', { name: 'INI-0001 Synthetic' }).getAttribute('href')).toBe(
      '/app/initiatives/i-1',
    );
    expect(gates.getByText(/as product-owner \(due/)).toBeTruthy();
    expect(gates.getByText(/INI-0002/).parentElement?.textContent).not.toContain('due');
    expect(screen.getByText(/Which markets\?/)).toBeTruthy();
    expect(screen.getByText(/paused after the agent failed/)).toBeTruthy();
  });

  it('says when each list is empty', async () => {
    fakeApi({ 'GET /me': { body: OWNER }, 'GET /me/inbox': { body: EMPTY_INBOX } });
    renderApp('/');

    expect(await screen.findByText('Nothing to approve.')).toBeTruthy();
    expect(screen.getByText('No open blocking questions.')).toBeTruthy();
    expect(screen.getByText('No paused agent drafts.')).toBeTruthy();
  });
});

describe('Initiatives list', () => {
  it('shows a page and moves to the next and back', async () => {
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      'GET /initiatives?limit=25&offset=0': { body: { items: [ITEM], total: 30 } },
      'GET /initiatives?limit=25&offset=25': {
        body: { items: [{ ...ITEM, id: 'i-26', key: 'INI-0026', currentStep: null }], total: 30 },
      },
    });
    renderApp('/initiatives');
    const user = userEvent.setup();

    expect(await screen.findByRole('link', { name: 'INI-0001 Synthetic' })).toBeTruthy();
    expect(screen.getByText('draft-brief')).toBeTruthy();
    expect(screen.getByText('1–25 of 30')).toBeTruthy();
    expect(
      /** @type {HTMLButtonElement} */ (screen.getByRole('button', { name: 'Previous' })).disabled,
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('26–30 of 30')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(
      /** @type {HTMLButtonElement} */ (screen.getByRole('button', { name: 'Next' })).disabled,
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('1–25 of 30')).toBeTruthy();
    expect(calls.filter((call) => call.path.startsWith('/initiatives?'))).toHaveLength(3);
  });

  it('says when there are none', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /initiatives?limit=25&offset=0': { body: { items: [], total: 0 } },
    });
    renderApp('/initiatives');

    expect(await screen.findByText('No Initiatives yet.')).toBeTruthy();
    expect(screen.getByText('0–0 of 0')).toBeTruthy();
  });
});

/** Platform facts where no confirmation is needed (no external model). */
const NO_MODEL = { dataClass: 'synthetic', externalModel: false, dataConfirmationRequired: false };
/** Platform facts on dev: synthetic data, drafts go to the model. */
const ON_DEV = { dataClass: 'synthetic', externalModel: true, dataConfirmationRequired: true };

describe('new request', () => {
  it('creates the Initiative without empty notes, then opens it', async () => {
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      'GET /platform-info': { body: NO_MODEL },
      'POST /initiatives': { status: 201, body: { id: 'i-9', key: 'INI-0009' } },
      'GET /initiatives/i-9': {
        body: { ...INITIATIVE, id: 'i-9', key: 'INI-0009', title: 'Faster sign-up' },
      },
    });
    const { router } = renderApp('/initiatives/new');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Title'), 'Faster sign-up');
    await user.type(screen.getByLabelText('Business request'), 'A synthetic request.');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('heading', { name: 'INI-0009 Faster sign-up' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/initiatives/i-9');
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      title: 'Faster sign-up',
      request: 'A synthetic request.',
    });
  });

  it('sends notes when given, and shows why the server refused', async () => {
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      'GET /platform-info': { body: NO_MODEL },
      'POST /initiatives': {
        status: 403,
        body: {
          error: {
            code: 'NOT_AUTHORISED',
            message: 'Your roles do not allow you to create an Initiative',
          },
        },
      },
    });
    renderApp('/initiatives/new');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Title'), 'T');
    await user.type(screen.getByLabelText('Business request'), 'R');
    await user.type(screen.getByLabelText('Stakeholder notes (optional)'), 'N');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your roles do not allow you to create an Initiative',
    );
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      title: 'T',
      request: 'R',
      notes: 'N',
    });
    expect(
      /** @type {HTMLButtonElement} */ (screen.getByRole('button', { name: 'Create' })).disabled,
    ).toBe(false);
  });
});

describe('data confirmation on dev', () => {
  it('shows the banner on every page and needs the tick before creating', async () => {
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      'GET /platform-info': { body: ON_DEV },
      'POST /initiatives': { status: 201, body: { id: 'i-9', key: 'INI-0009' } },
      'GET /initiatives/i-9': { body: { ...INITIATIVE, id: 'i-9', key: 'INI-0009' } },
    });
    renderApp('/initiatives/new');
    const user = userEvent.setup();

    expect((await screen.findByRole('note')).textContent).toBe(
      'Dev: synthetic data only. Drafts are sent to Anthropic.',
    );
    await user.type(await screen.findByLabelText('Title'), 'T');
    await user.type(screen.getByLabelText('Business request'), 'R');
    const create = /** @type {HTMLButtonElement} */ (
      screen.getByRole('button', { name: 'Create' })
    );
    expect(create.disabled).toBe(true);
    await user.click(
      screen.getByLabelText('This request contains no client, company or personal data'),
    );
    await user.click(create);

    await screen.findByRole('heading', { name: 'INI-0009 Synthetic' });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      title: 'T',
      request: 'R',
      dataConfirmed: true,
    });
  });

  it('shows no banner and no tick box where no confirmation is needed', async () => {
    fakeApi({ 'GET /me': { body: OWNER }, 'GET /platform-info': { body: NO_MODEL } });
    renderApp('/initiatives/new');

    await screen.findByLabelText('Title');
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('still asks for the tick when the platform facts cannot be read', async () => {
    fakeApi({ 'GET /me': { body: OWNER } });
    renderApp('/initiatives/new');

    expect(
      await screen.findByLabelText('This request contains no client, company or personal data'),
    ).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });
});

describe('Initiative page', () => {
  it('shows the error when the Initiative cannot be read', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /initiatives/missing': {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Initiative not found' } },
      },
    });
    renderApp('/initiatives/missing');

    expect((await screen.findByRole('alert')).textContent).toBe('Initiative not found');
  });
});
