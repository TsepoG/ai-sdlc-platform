// @ts-check
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { describeEvent, eventDetails } from '../src/timeline-words.js';
import { fakeApi, INITIATIVE, OWNER, renderApp } from './render.jsx';

const NAMES = new Map([['brief', 'Brief']]);
const HASH = '3f2a'.repeat(16);

/**
 * A synthetic event.
 * @param {string} action Action.
 * @param {Record<string, unknown>} [data] Details.
 * @param {Partial<import('../src/types.js').TimelineEvent>} [extra] Other fields.
 * @returns {import('../src/types.js').TimelineEvent} The event.
 */
function event(action, data = {}, extra = {}) {
  return {
    seq: '7',
    id: `e-${action}`,
    occurredAt: '2026-12-01T10:00:00.000Z',
    actorType: 'user',
    actorId: 'u-owner',
    actorName: 'Tsepo',
    action,
    entityType: 'decision',
    entityId: 'd-1',
    data,
    prevHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    ...extra,
  };
}

describe('describeEvent', () => {
  it.each([
    [
      'decision.recorded',
      { stageKey: 'brief', outcome: 'approve', packageHash: HASH },
      'Tsepo approved the Brief package (hash 3f2a3f2a…)',
    ],
    [
      'decision.recorded',
      { outcome: 'request_changes', packageHash: HASH },
      'Tsepo requested changes to the the stage package (hash 3f2a3f2a…)',
    ],
    [
      'decision.recorded',
      { stageKey: 'gamma', outcome: 'odd', packageHash: HASH },
      'Tsepo odd the gamma package (hash 3f2a3f2a…)',
    ],
    [
      'package.submitted',
      { stageKey: 'brief', packageHash: HASH },
      'Tsepo submitted the Brief package for review (hash 3f2a3f2a…)',
    ],
    ['initiative.created', {}, 'Tsepo created the request'],
    [
      'initiative.awaiting_stage',
      { stageKey: 'ux-design' },
      'Waiting for ux-design, which is not enabled yet',
    ],
    ['initiative.done', {}, 'The Initiative is done'],
    ['initiative.cancelled', {}, 'The Initiative was cancelled'],
    ['stage_run.started', { stageKey: 'brief', attempt: 2 }, 'Brief started (attempt 2)'],
    ['stage_run.approved', { stageKey: 'brief' }, 'Brief approved'],
    ['stage_run.restarted', { cycle: 3 }, 'Review restarted (cycle 3)'],
    [
      'stage_run.reopened',
      { stageKey: 'brief', attempt: 2 },
      'Tsepo edited an approved document, reopening Brief (attempt 2)',
    ],
    ['stage_run.superseded', {}, 'A stage run was superseded'],
    ['stage_run.upstream_changed', {}, 'A later stage now waits: an earlier stage reopened'],
    ['version.saved', { number: 3 }, 'Tsepo saved version 3'],
    ['version.carried_over', {}, 'An approved version was carried over into the reopened stage'],
    ['agent_run.requested', {}, 'Tsepo asked the agent to draft again'],
    [
      'agent_run.started',
      { provider: 'stub', model: 'stub-model', templateVersion: 'brief/v1' },
      'Agent started drafting with stub stub-model (template brief/v1)',
    ],
    [
      'agent_run.succeeded',
      { outputVersionIds: ['a', 'b', 'c', 'd'], tokensIn: 100, tokensOut: 50, costUsd: 0.0012 },
      'Agent drafted 4 documents (150 tokens, US$ 0.0012)',
    ],
    [
      'agent_run.succeeded',
      { tokensIn: 0, tokensOut: 0, costUsd: 0 },
      'Agent drafted 0 documents (0 tokens, US$ 0.0000)',
    ],
    ['agent_run.failed', { errorCode: 'PROVIDER_TIMEOUT' }, 'Agent run failed (PROVIDER_TIMEOUT)'],
    ['agent_run.superseded', {}, 'Agent draft discarded (the stage moved on)'],
    ['agent_run.tool_refused', {}, 'Agent was refused a tool it is not allowed to use'],
    ['step_run.paused', {}, 'Drafting paused: the agent failed and needs a re-run'],
    ['step_run.resumed', {}, 'Tsepo resumed drafting'],
    ['package.superseded', {}, 'An earlier package was replaced by a new submission'],
    ['question.added', { blocking: true }, 'Tsepo raised a blocking open question'],
    ['question.added', { blocking: false }, 'Tsepo raised an open question'],
    ['question.answered', {}, 'Tsepo answered an open question'],
    ['question.deferred', {}, 'Tsepo left a question for the next stage'],
    ['question.superseded', {}, 'Tsepo dropped an earlier question in a new draft'],
    ['comment.added', {}, 'Tsepo commented on a version'],
    ['something.new', {}, 'Tsepo: something.new'],
    ['constructor', {}, 'Tsepo: constructor'],
    ['toString', {}, 'Tsepo: toString'],
  ])('%s reads in plain words', (action, data, text) => {
    expect(describeEvent(event(action, data), NAMES)).toBe(text);
  });

  it.each([
    [{ actorType: 'agent', actorName: null }, 'agent'],
    [{ actorType: 'system', actorName: null }, 'the platform'],
    [{ actorName: null }, 'u-owner'],
  ])('names the actor %o as %s', (extra, who) => {
    const actor = /** @type {Partial<import('../src/types.js').TimelineEvent>} */ (extra);
    expect(describeEvent(event('initiative.created', {}, actor), NAMES)).toBe(
      `${who} created the request`,
    );
  });
});

describe('eventDetails', () => {
  it('shows IDs, hashes, counts and codes, and never titles or text', () => {
    const details = eventDetails(
      event('initiative.created', {
        title: 'Secret title',
        text: 'Some text',
        versionIds: ['v-1', 'v-2'],
        packageHash: HASH,
        attempt: 2,
        reworkTarget: null,
      }),
    );

    expect(details).toContainEqual(['versionIds', 'v-1, v-2']);
    expect(details).toContainEqual(['packageHash', HASH]);
    expect(details).toContainEqual(['attempt', '2']);
    expect(details).toContainEqual(['Hash', '1'.repeat(64)]);
    expect(JSON.stringify(details)).not.toMatch(/Secret title|Some text/);
  });
});

/** The routes the Initiative page calls, with a two-page timeline. */
const PAGE_ROUTES = {
  'GET /me': { body: OWNER },
  'GET /initiatives/i-1': { body: { ...INITIATIVE, stageRuns: [] } },
  'GET /stages': { body: { stages: [{ key: 'brief', name: 'Brief' }] } },
  'GET /initiatives/i-1/agent-runs': {
    body: {
      runs: [
        {
          id: 'ar-1',
          stageKey: 'brief',
          attempt: 1,
          status: 'succeeded',
          provider: 'anthropic',
          model: 'claude-sonnet-5-5',
          templateVersion: 'brief/v1',
          tokensIn: 1200,
          tokensOut: 800,
          costUsd: 0.0345,
          durationMs: 12500,
          errorCode: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'ar-0',
          stageKey: 'brief',
          attempt: 1,
          status: 'failed',
          provider: 'anthropic',
          model: 'claude-sonnet-5-5',
          templateVersion: 'brief/v1',
          tokensIn: null,
          tokensOut: null,
          costUsd: null,
          durationMs: null,
          errorCode: 'PROVIDER_TIMEOUT',
          createdAt: '2026-12-01T09:00:00.000Z',
        },
      ],
    },
  },
  'GET /initiatives/i-1/timeline?limit=50': {
    body: {
      events: [
        event('decision.recorded', { stageKey: 'brief', outcome: 'approve', packageHash: HASH }),
      ],
      nextBefore: '7',
    },
  },
  'GET /initiatives/i-1/timeline?limit=50&before=7': {
    body: { events: [event('initiative.created', {}, { id: 'e-0', seq: '1' })], nextBefore: null },
  },
};

describe('timeline on the Initiative page', () => {
  it('lists events newest first in plain words, and loads older ones', async () => {
    fakeApi(PAGE_ROUTES);
    renderApp('/initiatives/i-1');
    const user = userEvent.setup();

    const timeline = within(await screen.findByRole('region', { name: 'Timeline' }));
    expect(
      await timeline.findByText('Tsepo approved the Brief package (hash 3f2a3f2a…)'),
    ).toBeTruthy();
    await user.click(timeline.getByRole('button', { name: 'Show older events' }));

    expect(await timeline.findByText('Tsepo created the request')).toBeTruthy();
    expect(timeline.queryByRole('button', { name: 'Show older events' })).toBeNull();
    expect(timeline.getAllByText('Details')).toHaveLength(2);
  });

  it('says when older events cannot be loaded', async () => {
    const routes = Object.fromEntries(
      Object.entries(PAGE_ROUTES).filter(([route]) => !route.includes('before=')),
    );
    fakeApi(routes);
    renderApp('/initiatives/i-1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Show older events' }));

    expect((await screen.findByRole('alert')).textContent).toContain('timeline');
  });

  it.each([
    [{ ok: true, checked: 42 }, 'History intact: 42 events checked'],
    [
      { ok: false, checked: 5, firstBreak: { seq: '9', id: null, reason: 'hash_mismatch' } },
      'History broken at event 9 (hash mismatch); 5 events checked before it',
    ],
  ])('verifies the history: %o', async (result, text) => {
    fakeApi({ ...PAGE_ROUTES, 'GET /initiatives/i-1/timeline/verify': { body: result } });
    renderApp('/initiatives/i-1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Verify history' }));

    expect((await screen.findByRole('status')).textContent).toBe(text);
  });

  it('says when the history cannot be checked', async () => {
    fakeApi(PAGE_ROUTES);
    renderApp('/initiatives/i-1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Verify history' }));

    expect((await screen.findByRole('status')).textContent).toMatch(/^Could not check the history/);
  });

  it('shows each agent run with provider, model, template version, tokens, cost and duration', async () => {
    fakeApi(PAGE_ROUTES);
    renderApp('/initiatives/i-1');

    const runs = within(await screen.findByRole('region', { name: 'Agent runs' }));
    const [, first, second] = runs.getAllByRole('row');

    expect(
      within(first)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      'brief #1',
      'succeeded',
      'anthropic',
      'claude-sonnet-5-5',
      'brief/v1',
      '2000',
      'US$ 0.0345',
      '12.5 s',
    ]);
    expect(within(second).getByText('failed (PROVIDER_TIMEOUT)')).toBeTruthy();
    expect(within(second).getByText('—')).toBeTruthy();
  });

  it('shows no agent runs section before the first run', async () => {
    fakeApi({ ...PAGE_ROUTES, 'GET /initiatives/i-1/agent-runs': { body: { runs: [] } } });
    renderApp('/initiatives/i-1');

    await screen.findByRole('region', { name: 'Timeline' });

    expect(screen.queryByRole('region', { name: 'Agent runs' })).toBeNull();
  });
});
