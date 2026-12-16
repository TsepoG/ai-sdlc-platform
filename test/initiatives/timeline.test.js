// @ts-check
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '../../src/errors/index.js';
import { AUTHOR, createHarness, READER, withRoles } from './harness.js';

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** @type {import('./harness.js').Harness} */
let harness;
/** @type {string} */
let initiativeId;

beforeEach(async () => {
  harness = await createHarness();
  ({ id: initiativeId } = await harness.service.createInitiative(
    { title: 'Synthetic', request: 'A synthetic request.' },
    AUTHOR,
  ));
});

afterEach(async () => {
  await harness.close();
});

/**
 * Change an audit event behind the insert-only trigger, as an attacker with table rights could.
 * @param {string} initiative Initiative whose newest event to change.
 * @returns {Promise<void>}
 */
async function tamperWith(initiative) {
  const { pool } = harness.db;
  await pool.query('ALTER TABLE audit_events DISABLE TRIGGER audit_events_insert_only');
  await pool.query(
    `UPDATE audit_events SET data = '{"note":"forged"}' WHERE seq = (
       SELECT max(seq) FROM audit_events WHERE initiative_id = $1)`,
    [initiative],
  );
  await pool.query('ALTER TABLE audit_events ENABLE TRIGGER audit_events_insert_only');
}

describe('timeline pages', () => {
  it('returns events newest first, a page at a time, until the oldest', async () => {
    const all = await harness.service.getTimeline(initiativeId, READER);

    /** @type {string[]} */
    const paged = [];
    /** @type {string | undefined} */
    let before;
    let pages = 0;
    do {
      const page = await harness.service.getTimelinePage(
        initiativeId,
        { limit: 2, before },
        READER,
      );
      paged.push(...page.events.map((event) => event.id));
      before = page.nextBefore ?? undefined;
      pages += 1;
    } while (before !== undefined);

    expect(paged).toEqual(all.map((event) => event.id).reverse());
    expect(pages).toBe(Math.ceil(all.length / 2));
  });

  it('names a signed-in actor, and leaves others unnamed', async () => {
    const { rows } = await harness.db.pool.query(
      `INSERT INTO users (subject, email, display_name, created_at, last_sign_in_at)
       VALUES ('sub-1', 'synthetic@example.com', 'Synthetic Person', now(), now()) RETURNING id`,
    );
    const person = withRoles({ type: 'user', id: rows[0].id }, ['requester']);
    const { id } = await harness.service.createInitiative(
      { title: 'Named', request: 'A synthetic request.' },
      person,
    );

    const { events } = await harness.service.getTimelinePage(id, { limit: 1 }, READER);
    const theirs = await harness.service.getTimelinePage(initiativeId, { limit: 1 }, READER);

    expect(events[0].actorName).toBe('Synthetic Person');
    expect(theirs.events[0].actorName).toBeNull();
  });

  it('refuses an unknown Initiative', async () => {
    await expect(
      harness.service.getTimelinePage(UNKNOWN_ID, { limit: 5 }, READER),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('verifying the history', () => {
  it('checks the whole chain and counts only this Initiative’s events', async () => {
    await harness.service.createInitiative({ title: 'Other', request: 'Other.' }, AUTHOR);
    const own = (await harness.service.getTimeline(initiativeId, READER)).length;

    expect(await harness.service.verifyTimeline(initiativeId, READER)).toEqual({
      ok: true,
      checked: own,
    });
  });

  it('reports a change to one of its own events, with the event', async () => {
    await tamperWith(initiativeId);

    const result = await harness.service.verifyTimeline(initiativeId, READER);

    expect(result).toMatchObject({ ok: false, firstBreak: { reason: 'hash_mismatch' } });
    expect(result.ok === false && result.firstBreak.id).toEqual(expect.any(String));
  });

  it('reports a break in another Initiative’s event without naming it', async () => {
    const { id: other } = await harness.service.createInitiative(
      { title: 'Other', request: 'Other.' },
      AUTHOR,
    );
    await tamperWith(other);

    const result = await harness.service.verifyTimeline(initiativeId, READER);

    expect(result).toMatchObject({ ok: false, firstBreak: { id: null, reason: 'hash_mismatch' } });
  });

  it('refuses an unknown Initiative', async () => {
    await expect(harness.service.verifyTimeline(UNKNOWN_ID, READER)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('agent run details', () => {
  it('lists each run with provider, model, template version, tokens, cost, duration and status', async () => {
    const view = await harness.service.getInitiative(initiativeId, READER);
    const stageRunId = view.stageRuns[0].id;
    await harness.db.pool.query(
      `INSERT INTO agent_runs (stage_run_id, agent_key, agent_version, provider, model,
         template_version, status, tokens_in, tokens_out, cost_usd, duration_ms, created_at)
       VALUES ($1, 'product-brief-agent', '1', 'stub', 'stub-model', 'brief/v1', 'succeeded',
         120, 80, 0.0123, 4500, now())`,
      [stageRunId],
    );

    const runs = await harness.service.listAgentRuns(initiativeId, READER);

    expect(runs).toEqual([
      expect.objectContaining({
        stageRunId,
        stageKey: 'brief',
        attempt: 1,
        status: 'succeeded',
        provider: 'stub',
        model: 'stub-model',
        templateVersion: 'brief/v1',
        tokensIn: 120,
        tokensOut: 80,
        costUsd: 0.0123,
        durationMs: 4500,
        errorCode: null,
      }),
    ]);
  });

  it('refuses an unknown Initiative', async () => {
    await expect(harness.service.listAgentRuns(UNKNOWN_ID, READER)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
