// @ts-check
// End to end over HTTP, with the real job worker and external models off: create an
// Initiative, let the Brief agent draft on the stub, submit the draft and approve it.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalContentStore } from '../../src/content/index.js';
import { createApp } from '../../src/server/index.js';
import { createTestDatabase } from '../db/test-database.js';
import { captureLogger, testConfig } from './helpers.js';

/** The requester is also the product owner: they may approve a draft they did not edit. */
const REQUESTER = { 'x-dev-user-id': 'u-requester', 'x-dev-user-roles': 'product-owner' };
const CONTRIBUTOR = { 'x-dev-user-id': 'u-contributor', 'x-dev-user-roles': 'contributor' };
const OUTPUTS = ['feature-hypothesis', 'user-journeys', 'nfrs', 'epics'];

/** @type {import('../db/test-database.js').TestDatabase} */
let db;
/** @type {string} */
let dir;
/** @type {import('../../src/server/index.js').AppServer} */
let app;

beforeAll(async () => {
  db = await createTestDatabase({ migrated: false });
  dir = await mkdtemp(join(tmpdir(), 'flow-content-'));
  app = await createApp({
    config: {
      ...testConfig,
      workflowApiEnabled: true,
      authMode: 'dev-headers',
      worker: { ...testConfig.worker, enabled: true, pollIntervalMs: 5 },
    },
    logger: captureLogger().logger,
    pool: db.pool,
    contentStore: createLocalContentStore({ dir }),
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/** @typedef {{ type: string, latestVersionId: string | null }} ArtifactBody */
/** @typedef {{ id: string, artifacts: ArtifactBody[] }} StageRunBody */

/**
 * Send a JSON request.
 * @param {'GET' | 'POST'} method Method.
 * @param {string} url Path.
 * @param {Record<string, string>} headers Identity headers.
 * @param {Record<string, unknown>} [payload] Body.
 * @returns {Promise<import('light-my-request').Response>} Response.
 */
function send(method, url, headers, payload) {
  return app.inject({ method, url, headers, payload });
}

/**
 * Poll the Initiative until every Brief output has a version, or fail after 5 seconds.
 * @param {string} id Initiative ID.
 * @returns {Promise<StageRunBody>} Its Brief stage run.
 */
async function waitForDraft(id) {
  for (let waited = 0; waited < 5000; waited += 20) {
    /** @type {StageRunBody} */
    const run = (await send('GET', `/initiatives/${id}`, CONTRIBUTOR)).json().stageRuns[0];
    const outputs = run.artifacts.filter((artifact) => OUTPUTS.includes(artifact.type));
    if (outputs.every((artifact) => artifact.latestVersionId !== null)) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The agent did not draft within 5 seconds');
}

describe('the Brief stage with its agent, end to end', () => {
  it('drafts on creation, and the product owner who asked approves the unedited draft', async () => {
    const created = await send('POST', '/initiatives', REQUESTER, {
      title: 'Synthetic points reminder',
      request: 'Shoppers at a fictional store forget their points.',
      notes: 'Pilot in one store.',
    });
    expect(created.statusCode).toBe(201);
    const initiativeId = created.json().id;

    const run = await waitForDraft(initiativeId);
    const versionIds = run.artifacts
      .filter((artifact) => OUTPUTS.includes(artifact.type))
      .map((artifact) => artifact.latestVersionId);
    const drafted = await send('GET', `/versions/${versionIds[0]}`, CONTRIBUTOR);
    expect(drafted.json()).toMatchObject({
      createdByType: 'agent',
      createdById: 'product-brief-agent',
    });

    // A contributor submits; the requester, who only supplied the request, decides.
    const submitted = await send('POST', `/stage-runs/${run.id}/packages`, CONTRIBUTOR, {
      versionIds,
    });
    expect(submitted.statusCode).toBe(201);
    const { gateRunId, packageHash } = submitted.json();

    const decided = await send('POST', `/gate-runs/${gateRunId}/decisions`, REQUESTER, {
      outcome: 'approve',
      packageHash,
    });
    expect(decided.statusCode).toBe(201);
    expect(decided.json().move).toEqual({ kind: 'stage_approved' });

    const after = await send('GET', `/initiatives/${initiativeId}`, REQUESTER);
    expect(after.json()).toMatchObject({
      status: 'awaiting_stage',
      currentStageKey: 'requirements-analysis',
    });
    const timeline = await send('GET', `/initiatives/${initiativeId}/timeline`, REQUESTER);
    /** @type {Array<{ action: string }>} */
    const events = timeline.json().events;
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['agent_run.started', 'agent_run.succeeded', 'stage_run.approved']),
    );
    const { rows } = await db.pool.query(
      'SELECT provider, model, template_version, status FROM agent_runs',
    );
    expect(rows).toEqual([
      { provider: 'stub', model: 'stub-model', template_version: 'brief/v3', status: 'succeeded' },
    ]);
  });
});
