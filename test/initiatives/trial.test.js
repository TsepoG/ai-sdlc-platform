// @ts-check
// Trial feedback: product owners rate drafts (one rating per person per run, changeable,
// audited), and the trial summary reports per Initiative what approving it took.
import { afterEach, describe, expect, it } from 'vitest';
import {
  InvalidTransitionError,
  NotAuthorisedError,
  NotFoundError,
} from '../../src/errors/index.js';
import { AUTHOR, createHarness, draftAndSubmit, READER, REVIEWER, withRoles } from './harness.js';

const OWNER = withRoles(REVIEWER, ['product-owner']);
const OTHER_OWNER = withRoles({ type: 'user', id: 'u-po-2' }, ['product-owner']);
const MISSING = '00000000-0000-4000-8000-000000000000';

/** @type {import('./harness.js').Harness} */
let harness;

afterEach(async () => {
  await harness.close();
});

/**
 * Create a synthetic Initiative.
 * @param {string} title Title.
 * @returns {Promise<string>} Its ID.
 */
async function newInitiative(title) {
  const { id } = await harness.service.createInitiative(
    { title, request: 'A synthetic request.' },
    AUTHOR,
  );
  return id;
}

/**
 * Record an agent run on the Initiative's Brief stage run.
 * @param {string} initiativeId Initiative.
 * @param {string} [status] Run status.
 * @returns {Promise<string>} The run ID.
 */
async function agentRun(initiativeId, status = 'succeeded') {
  const view = await harness.service.getInitiative(initiativeId, READER);
  const { rows } = await harness.db.pool.query(
    `INSERT INTO agent_runs (stage_run_id, agent_key, agent_version, provider, model,
       template_version, status, tokens_in, tokens_out, cost_usd, duration_ms, created_at)
     VALUES ($1, 'product-brief-agent', '1', 'stub', 'stub-model', 'brief/v1', $2,
       100, 50, 0.01, 1000, now()) RETURNING id`,
    [view.stageRuns[0].id, status],
  );
  return rows[0].id;
}

describe('rating a draft', () => {
  it('stores one rating per person per run, lets them change it, and audits each change', async () => {
    harness = await createHarness();
    const initiativeId = await newInitiative('Synthetic');
    const runId = await agentRun(initiativeId);

    const first = await harness.service.rateDraft(runId, { rating: 'partly_useful' }, OWNER);
    const changed = await harness.service.rateDraft(
      runId,
      { rating: 'useful', comment: 'SYNTHETIC COMMENT' },
      OWNER,
    );
    await harness.service.rateDraft(runId, { rating: 'not_useful' }, OTHER_OWNER);

    expect(first).toMatchObject({ agentRunId: runId, rating: 'partly_useful', comment: null });
    expect(changed).toMatchObject({ rating: 'useful', comment: 'SYNTHETIC COMMENT' });
    const { rows } = await harness.db.pool.query(
      'SELECT rater_id, rating FROM draft_ratings ORDER BY rater_id',
    );
    expect(rows).toEqual([
      { rater_id: OTHER_OWNER.id, rating: 'not_useful' },
      { rater_id: OWNER.id, rating: 'useful' },
    ]);
    const { rows: events } = await harness.db.pool.query(
      `SELECT actor_id, entity_id, data FROM audit_events WHERE action = 'draft.rated' ORDER BY seq`,
    );
    expect(events).toEqual([
      {
        actor_id: OWNER.id,
        entity_id: runId,
        data: { rating: 'partly_useful', previousRating: null, hasComment: false },
      },
      {
        actor_id: OWNER.id,
        entity_id: runId,
        data: { rating: 'useful', previousRating: 'partly_useful', hasComment: true },
      },
      {
        actor_id: OTHER_OWNER.id,
        entity_id: runId,
        data: { rating: 'not_useful', previousRating: null, hasComment: false },
      },
    ]);
    const runs = await harness.service.listAgentRuns(initiativeId, OWNER);
    expect(runs[0].myRating).toEqual({ rating: 'useful', comment: 'SYNTHETIC COMMENT' });
    expect((await harness.service.listAgentRuns(initiativeId, READER))[0].myRating).toBeNull();
  });

  it('refuses a run that produced no draft, a missing run, and anyone but a product owner', async () => {
    harness = await createHarness();
    const initiativeId = await newInitiative('Synthetic');
    const failed = await agentRun(initiativeId, 'failed');
    const runId = await agentRun(initiativeId);

    await expect(harness.service.rateDraft(failed, { rating: 'useful' }, OWNER)).rejects.toThrow(
      InvalidTransitionError,
    );
    await expect(harness.service.rateDraft(MISSING, { rating: 'useful' }, OWNER)).rejects.toThrow(
      NotFoundError,
    );
    for (const principal of [AUTHOR, READER]) {
      await expect(
        harness.service.rateDraft(runId, { rating: 'useful' }, principal),
      ).rejects.toThrow(NotAuthorisedError);
    }
    expect(await harness.count('audit_events')).toBeGreaterThan(0);
    const { rows } = await harness.db.pool.query('SELECT count(*)::int AS n FROM draft_ratings');
    expect(rows[0].n).toBe(0);
  });
});

describe('trial summary', () => {
  it('reports rating, edits, rounds of changes, time to approval, tokens and cost', async () => {
    harness = await createHarness({ separationOfDuties: 'off' });
    const service = harness.service;
    const approvedId = await newInitiative('Synthetic: approved');
    const pendingId = await newInitiative('Synthetic: pending');
    await newInitiative('Synthetic: never drafted');
    const approvedRun = await agentRun(approvedId);
    await agentRun(approvedId, 'failed');
    await agentRun(pendingId);
    await service.rateDraft(approvedRun, { rating: 'not_useful' }, OTHER_OWNER);
    await service.rateDraft(approvedRun, { rating: 'useful' }, OWNER);

    const first = await draftAndSubmit(harness, approvedId, 'brief', '# One');
    await service.decide(
      /** @type {string} */ (first.gateRunId),
      { outcome: 'request_changes', packageHash: first.packageHash, feedback: 'More.' },
      OWNER,
    );
    const second = await draftAndSubmit(harness, approvedId, 'brief', '# Two');
    await service.decide(
      /** @type {string} */ (second.gateRunId),
      { outcome: 'approve', packageHash: second.packageHash },
      OWNER,
    );

    const summary = await service.trialSummary(withRoles(READER, ['auditor']));

    expect(summary.totals).toEqual({ initiatives: 2, rated: 1, useful: 1 });
    expect(summary.initiatives.map((row) => row.title)).toEqual([
      'Synthetic: approved',
      'Synthetic: pending',
    ]);
    expect(summary.initiatives[0]).toMatchObject({
      rating: 'useful',
      ratings: 2,
      humanEdits: 2,
      changeRounds: 1,
      tokens: 300,
      costUsd: 0.02,
    });
    expect(summary.initiatives[0].msToApproval).toBeGreaterThanOrEqual(0);
    expect(summary.initiatives[1]).toMatchObject({
      rating: null,
      ratings: 0,
      humanEdits: 0,
      changeRounds: 0,
      msToApproval: null,
      tokens: 150,
    });
  });

  it('is for product owners and auditors only', async () => {
    harness = await createHarness();

    await expect(harness.service.trialSummary(AUTHOR)).rejects.toThrow(NotAuthorisedError);
    expect(await harness.service.trialSummary(OWNER)).toEqual({
      initiatives: [],
      totals: { initiatives: 0, rated: 0, useful: 0 },
    });
  });
});
