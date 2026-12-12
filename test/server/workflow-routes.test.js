// @ts-check
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalContentStore } from '../../src/content/index.js';
import { createWorkflowService } from '../../src/initiatives/index.js';
import { loadStages } from '../../src/stages/index.js';
import { createTestDatabase } from '../db/test-database.js';
import { loadRealPermissions } from '../initiatives/harness.js';
import { buildTestServer, REAL_STAGES_DIR } from './helpers.js';

const AUTHOR = { 'x-dev-user-id': 'u-author', 'x-dev-user-roles': 'requester,contributor' };
const REVIEWER = { 'x-dev-user-id': 'u-reviewer', 'x-dev-user-roles': 'product-owner' };
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** @type {import('../db/test-database.js').TestDatabase} */
let db;
/** @type {string} */
let dir;
/** @type {import('../../src/server/index.js').AppServer} */
let app;

beforeAll(async () => {
  db = await createTestDatabase();
  dir = await mkdtemp(join(tmpdir(), 'routes-content-'));
  const stages = await loadStages(REAL_STAGES_DIR);
  const workflow = createWorkflowService({
    pool: db.pool,
    stages,
    contentStore: createLocalContentStore({ dir }),
    separationOfDuties: 'editors-and-submitters',
    permissions: await loadRealPermissions(),
  });
  ({ app } = buildTestServer({
    stages,
    workflow,
    config: { workflowApiEnabled: true, authMode: 'dev-headers' },
  }));
});

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/**
 * Send a JSON request.
 * @param {'GET' | 'POST' | 'PUT'} method Method.
 * @param {string} url Path.
 * @param {Record<string, string>} headers Identity headers.
 * @param {unknown} [payload] Body.
 * @returns {Promise<import('light-my-request').Response>} Response.
 */
function send(method, url, headers, payload) {
  return app.inject({
    method,
    url,
    headers,
    payload: /** @type {Record<string, unknown> | undefined} */ (payload),
  });
}

describe('workflow routes', () => {
  /** @type {Record<string, string>} */
  const state = {};

  it('creates an Initiative (201)', async () => {
    const response = await send('POST', '/initiatives', AUTHOR, {
      title: 'Synthetic',
      request: 'A synthetic request.',
      notes: 'Notes.',
    });

    expect(response.statusCode).toBe(201);
    state.initiativeId = response.json().id;
  });

  it('refuses a dataConfirmed that is not a boolean (400)', async () => {
    const response = await send('POST', '/initiatives', AUTHOR, {
      title: 'Synthetic',
      request: 'A synthetic request.',
      dataConfirmed: 'yes',
    });

    expect(response.statusCode).toBe(400);
  });

  it('reads the Initiative', async () => {
    const response = await send('GET', `/initiatives/${state.initiativeId}`, AUTHOR);

    expect(response.statusCode).toBe(200);
    const run = response.json().stageRuns[0];
    state.stageRunId = run.id;
    state.artifactId = run.artifacts.find(
      (/** @type {{ type: string }} */ a) => a.type === 'epics',
    ).id;
  });

  it('refuses to queue an agent run while the first one is still queued (409)', async () => {
    const response = await send('POST', `/stage-runs/${state.stageRunId}/agent-runs`, AUTHOR);

    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toMatch(/already queued/);
  });

  it('queues an agent run (202) once none is queued', async () => {
    // No worker runs here: settle the job creation queued, as if it had run.
    await db.pool.query(`UPDATE jobs SET status = 'done' WHERE type = 'agent-run'`);

    const response = await send('POST', `/stage-runs/${state.stageRunId}/agent-runs`, AUTHOR);

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ jobId: expect.any(String) });
    await db.pool.query(`UPDATE jobs SET status = 'done' WHERE type = 'agent-run'`);
  });

  it('saves a version (201) and reads it back with its content', async () => {
    const saved = await send('POST', `/artifacts/${state.artifactId}/versions`, AUTHOR, {
      content: '# Epics',
    });
    state.versionId = saved.json().id;

    const read = await send('GET', `/versions/${state.versionId}`, AUTHOR);

    expect(saved.statusCode).toBe(201);
    expect(read.json()).toMatchObject({ number: 1, content: '# Epics' });
  });

  it('submits a package (201)', async () => {
    const response = await send('POST', `/stage-runs/${state.stageRunId}/packages`, AUTHOR, {
      versionIds: [state.versionId],
    });

    expect(response.statusCode).toBe(201);
    state.gateRunId = response.json().gateRunId;
    state.packageHash = response.json().packageHash;
  });

  it('lists Initiatives with paging (200)', async () => {
    const response = await send('GET', '/initiatives?limit=1&offset=0', AUTHOR);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ limit: 1, offset: 0, total: 1 });
    expect(response.json().items[0]).toMatchObject({ id: state.initiativeId, status: 'active' });
  });

  it('shows the open gate in the reviewer’s inbox (200)', async () => {
    const response = await send('GET', '/me/inbox', REVIEWER);

    expect(response.statusCode).toBe(200);
    expect(response.json().gates[0]).toMatchObject({
      gateRunId: state.gateRunId,
      packageHash: state.packageHash,
    });
  });

  it('says what the caller’s roles allow (200)', async () => {
    const response = await send('GET', '/me/permissions', REVIEWER);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ read: true, 'initiative.create': true });
  });

  it('serves the version history and a diff (200)', async () => {
    const saved = await send('POST', `/artifacts/${state.artifactId}/versions`, AUTHOR, {
      content: '# Epics\nOne more.\n',
    });
    const history = await send('GET', `/artifacts/${state.artifactId}/versions`, AUTHOR);
    const diff = await send('GET', `/versions/${state.versionId}/diff/${saved.json().id}`, AUTHOR);

    expect(history.statusCode).toBe(200);
    expect(history.json().versions.map((/** @type {{ number: number }} */ v) => v.number)).toEqual([
      1, 2,
    ]);
    expect(diff.statusCode).toBe(200);
    const added = diff
      .json()
      .parts.filter((/** @type {{ change: string }} */ part) => part.change === 'added');
    expect(added.map((/** @type {{ text: string }} */ part) => part.text).join('')).toContain(
      'One more.',
    );
  });

  it('refuses a diff of versions of different artifacts with 400', async () => {
    const initiative = await send('GET', `/initiatives/${state.initiativeId}`, AUTHOR);
    const request = initiative
      .json()
      .stageRuns[0].artifacts.find(
        (/** @type {{ type: string }} */ a) => a.type === 'business-request',
      );
    const response = await send(
      'GET',
      `/versions/${request.latestVersionId}/diff/${state.versionId}`,
      AUTHOR,
    );

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a stale package hash with 409', async () => {
    const response = await send('POST', `/gate-runs/${state.gateRunId}/decisions`, REVIEWER, {
      outcome: 'approve',
      packageHash: 'f'.repeat(64),
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('STALE_PACKAGE');
  });

  it('refuses the package author with 403', async () => {
    const response = await send(
      'POST',
      `/gate-runs/${state.gateRunId}/decisions`,
      { 'x-dev-user-id': 'u-author', 'x-dev-user-roles': 'product-owner' },
      { outcome: 'approve', packageHash: state.packageHash },
    );

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('SEPARATION_OF_DUTIES');
  });

  it('records a decision (201)', async () => {
    const response = await send('POST', `/gate-runs/${state.gateRunId}/decisions`, REVIEWER, {
      outcome: 'approve',
      packageHash: state.packageHash,
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().move).toEqual({ kind: 'stage_approved' });
  });

  it('serves the timeline', async () => {
    const response = await send('GET', `/initiatives/${state.initiativeId}/timeline`, AUTHOR);

    expect(response.statusCode).toBe(200);
    expect(response.json().events[0].action).toBe('initiative.awaiting_stage');
  });

  it('pages the timeline and refuses a malformed cursor (400)', async () => {
    const first = await send('GET', `/initiatives/${state.initiativeId}/timeline?limit=2`, AUTHOR);
    const { nextBefore } = first.json();
    const next = await send(
      'GET',
      `/initiatives/${state.initiativeId}/timeline?limit=2&before=${nextBefore}`,
      AUTHOR,
    );
    const bad = await send('GET', `/initiatives/${state.initiativeId}/timeline?before=x`, AUTHOR);

    expect(first.json().events).toHaveLength(2);
    expect(Number(next.json().events[0].seq)).toBeLessThan(Number(nextBefore));
    expect(bad.statusCode).toBe(400);
  });

  it('verifies the history (200)', async () => {
    const response = await send(
      'GET',
      `/initiatives/${state.initiativeId}/timeline/verify`,
      AUTHOR,
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, checked: expect.any(Number) });
  });

  it('lists agent runs (200)', async () => {
    const response = await send('GET', `/initiatives/${state.initiativeId}/agent-runs`, AUTHOR);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ runs: [] });
  });

  it('rates a finished draft (200), refuses a bad rating (400) and a requester (403)', async () => {
    const { rows } = await db.pool.query(
      `INSERT INTO agent_runs (stage_run_id, agent_key, agent_version, provider, model,
         template_version, status) VALUES ($1, 'product-brief-agent', '1', 'stub', 'stub-model',
         'brief/v1', 'succeeded') RETURNING id`,
      [state.stageRunId],
    );
    const url = `/agent-runs/${rows[0].id}/rating`;

    const rated = await send('PUT', url, REVIEWER, { rating: 'useful', comment: 'Good start.' });
    const bad = await send('PUT', url, REVIEWER, { rating: 'great' });
    const refused = await send('PUT', url, AUTHOR, { rating: 'useful' });

    expect(rated.statusCode).toBe(200);
    expect(rated.json()).toMatchObject({ rating: 'useful', comment: 'Good start.' });
    expect(bad.statusCode).toBe(400);
    expect(refused.statusCode).toBe(403);
  });

  it('serves the trial summary to a product owner (200), not a requester (403)', async () => {
    const summary = await send('GET', '/trial/summary', REVIEWER);
    const refused = await send('GET', '/trial/summary', AUTHOR);

    expect(summary.statusCode).toBe(200);
    expect(summary.json().totals).toMatchObject({ rated: 1, useful: 1 });
    expect(refused.statusCode).toBe(403);
  });

  it('answers an open question', async () => {
    const question = await createQuestion(state.versionId);

    const response = await send('POST', `/open-questions/${question}/answer`, AUTHOR, {
      answer: 'Yes.',
    });

    expect(response.statusCode).toBe(200);
  });
});

/**
 * Raise a question directly through SQL (no route raises one in Phase 02).
 * @param {string} versionId Version.
 * @returns {Promise<string>} Question ID.
 */
async function createQuestion(versionId) {
  const { rows } = await db.pool.query(
    `INSERT INTO open_questions (version_id, text, blocking, status) VALUES ($1, 'Q?', false, 'open')
     RETURNING id`,
    [versionId],
  );
  return rows[0].id;
}

describe('workflow route errors', () => {
  it('refuses a request without identity with 401', async () => {
    const response = await send('POST', '/initiatives', {}, { title: 'x', request: 'x' });

    expect(response.statusCode).toBe(401);
  });

  it.each([
    '/initiatives',
    '/me/inbox',
    '/me/permissions',
    `/artifacts/${UNKNOWN_ID}/versions`,
    `/versions/${UNKNOWN_ID}/diff/${UNKNOWN_ID}`,
  ])('refuses GET %s without identity with 401', async (url) => {
    expect((await send('GET', url, {})).statusCode).toBe(401);
  });

  it('refuses an action the permission matrix does not give the role with 403', async () => {
    const auditor = { 'x-dev-user-id': 'u-auditor', 'x-dev-user-roles': 'auditor' };
    const response = await send('POST', '/initiatives', auditor, { title: 'x', request: 'x' });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('NOT_AUTHORISED');
  });

  it.each([
    ['POST', '/initiatives', { title: '', request: 'x' }],
    ['POST', '/initiatives', { title: 'x' }],
    ['POST', '/initiatives', { title: 'x', request: 'x', extra: 1 }],
    ['GET', '/initiatives/not-a-uuid', undefined],
    ['POST', `/gate-runs/${UNKNOWN_ID}/decisions`, { outcome: 'maybe', packageHash: 'x' }],
    ['POST', `/stage-runs/${UNKNOWN_ID}/packages`, { versionIds: [] }],
    ['POST', '/stage-runs/not-a-uuid/agent-runs', undefined],
    ['GET', '/initiatives?limit=0', undefined],
    ['GET', '/initiatives?limit=101', undefined],
    ['GET', '/initiatives?offset=-1', undefined],
    ['GET', '/initiatives?page=2', undefined],
    ['GET', `/versions/${UNKNOWN_ID}/diff/not-a-uuid`, undefined],
  ])('refuses %s %s with an invalid body or id (400)', async (method, url, payload) => {
    const response = await send(
      /** @type {'GET' | 'POST' | 'PUT'} */ (method),
      url,
      AUTHOR,
      payload,
    );

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['a NUL character', 'nul\u0000here'],
    ['a lone surrogate', 'broken\ud800text'],
  ])('refuses text containing %s with 400, not a database error', async (_name, title) => {
    const response = await send('POST', '/initiatives', AUTHOR, { title, request: 'x' });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain('title');
  });

  it('names the failing field but never echoes the value', async () => {
    const response = await send('POST', '/initiatives', AUTHOR, { title: 'x', request: 42 });

    expect(response.json().error.message).toContain('request');
    expect(response.json().error.message).not.toContain('42');
  });

  it('returns 404 when asked to re-run the agent of an unknown stage run', async () => {
    const response = await send('POST', `/stage-runs/${UNKNOWN_ID}/agent-runs`, AUTHOR);

    expect(response.statusCode).toBe(404);
  });

  it('returns 404 for an unknown Initiative', async () => {
    const response = await send('GET', `/initiatives/${UNKNOWN_ID}`, AUTHOR);

    expect(response.statusCode).toBe(404);
  });
});

describe('when the workflow API is off', () => {
  it.each([
    ['POST', '/initiatives'],
    ['GET', `/initiatives/${UNKNOWN_ID}`],
    ['POST', `/gate-runs/${UNKNOWN_ID}/decisions`],
    ['POST', `/stage-runs/${UNKNOWN_ID}/agent-runs`],
  ])('does not register %s %s (404)', async (method, url) => {
    const { app: off } = buildTestServer();

    const response = await off.inject({
      method: /** @type {'GET' | 'POST' | 'PUT'} */ (method),
      url,
      headers: REVIEWER,
      payload: method === 'POST' ? {} : undefined,
    });
    await off.close();

    expect(response.statusCode).toBe(404);
  });
});
