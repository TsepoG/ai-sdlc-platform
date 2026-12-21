// @ts-check
// Editing an approved artifact creates a new version and reopens review (MVP acceptance
// criterion), on the real Brief stage and on the three-stage fixture for downstream effects.
import { afterEach, describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../../src/audit/index.js';
import { InvalidTransitionError } from '../../src/errors/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  draftAndSubmit,
  READER,
  REVIEWER,
  THREE_STAGES,
  withRoles,
} from './harness.js';

/** @type {import('./harness.js').Harness} */
let harness;
/** @type {string} */
let initiativeId;

afterEach(async () => {
  await harness.close();
});

/**
 * Start a harness with one synthetic Initiative.
 * @param {Parameters<typeof createHarness>[0]} [options] Harness options.
 * @returns {Promise<void>}
 */
async function start(options) {
  harness = await createHarness(options);
  ({ id: initiativeId } = await harness.service.createInitiative(
    { title: 'Synthetic', request: 'A synthetic request.' },
    AUTHOR,
  ));
}

/**
 * Draft, submit and approve a stage.
 * @param {string} stageKey Stage.
 * @param {string[]} [roles] The reviewer's roles.
 * @returns {Promise<Awaited<ReturnType<typeof draftAndSubmit>>>} The approved package.
 */
async function approve(stageKey, roles = ['product-owner']) {
  const submitted = await draftAndSubmit(harness, initiativeId, stageKey);
  await harness.service.decide(
    /** @type {string} */ (submitted.gateRunId),
    { outcome: 'approve', packageHash: submitted.packageHash },
    withRoles(REVIEWER, roles),
  );
  return submitted;
}

/**
 * Stage runs as `key#attempt:state`, oldest first, and the Initiative's status and stage.
 * @returns {Promise<{ runs: string[], status: string, stage: string }>} Summary.
 */
async function summary() {
  const view = await harness.service.getInitiative(initiativeId, READER);
  return {
    runs: view.stageRuns.map((run) => `${run.stageKey}#${run.attempt}:${run.state}`),
    status: view.status,
    stage: view.currentStageKey,
  };
}

/**
 * The artifact the version belongs to.
 * @param {string} versionId Version ID.
 * @returns {Promise<string>} Artifact ID.
 */
async function artifactOf(versionId) {
  return (await harness.service.getVersion(versionId, READER)).artifactId;
}

describe('editing an approved Brief artifact', () => {
  it('creates a new version in a new attempt and reopens review, without re-drafting', async () => {
    await start();
    const approved = await approve('brief');
    expect((await summary()).status).toBe('awaiting_stage');

    const edited = await harness.service.saveVersion(
      await artifactOf(approved.versionId),
      { content: '# Edited after approval', sourceVersionIds: [approved.versionId] },
      AUTHOR,
    );

    expect(await summary()).toEqual({
      runs: ['brief#1:approved', 'brief#2:active'],
      status: 'active',
      stage: 'brief',
    });
    const reopened = await activeRun(harness, initiativeId, 'brief');
    expect(edited.number).toBe(2);
    expect(reopened.artifacts.find((a) => a.id === edited.artifactId)?.latestVersionId).toBe(
      edited.id,
    );
    expect(reopened.artifacts.map((a) => a.type).sort()).toEqual(
      ['business-request', 'epics', 'feature-hypothesis', 'nfrs', 'user-journeys'].sort(),
    );
    const jobs = await harness.db.pool.query(
      `SELECT count(*)::int AS n FROM jobs WHERE type = 'agent-run' AND payload->>'stageRunId' = $1`,
      [reopened.id],
    );
    expect(jobs.rows[0].n).toBe(0);
  });

  it('keeps the approved version as a copy with its author, and the edit as the next version', async () => {
    await start();
    const approved = await approve('brief');

    const edited = await harness.service.saveVersion(
      await artifactOf(approved.versionId),
      { content: '# Edited' },
      withRoles({ type: 'user', id: 'u-editor' }, ['contributor']),
    );

    const history = await harness.service.listVersions(edited.artifactId, READER);
    expect(history.versions.map((v) => [v.number, v.createdById, v.sourceVersionIds])).toEqual([
      [1, AUTHOR.id, [approved.versionId]],
      [2, 'u-editor', []],
    ]);
    expect(history.versions[0].contentHash).toBe(
      (await harness.service.getVersion(approved.versionId, READER)).contentHash,
    );
  });

  it('records one stage_run.reopened event with who, which artifact and which version', async () => {
    await start();
    const approved = await approve('brief');
    const artifactId = await artifactOf(approved.versionId);

    const edited = await harness.service.saveVersion(artifactId, { content: '# Edited' }, AUTHOR);

    const { rows } = await harness.db.pool.query(
      `SELECT actor_id, data FROM audit_events WHERE action = 'stage_run.reopened'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(AUTHOR.id);
    expect(rows[0].data).toMatchObject({
      stageKey: 'brief',
      attempt: 2,
      previousStageRunId: approved.stageRunId,
      artifactId,
      newArtifactId: edited.artifactId,
      versionId: edited.id,
      upstreamChanged: [],
    });
  });

  it('lets the edited package be submitted and approved again, and the chain verifies', async () => {
    await start();
    const approved = await approve('brief');
    const edited = await harness.service.saveVersion(
      await artifactOf(approved.versionId),
      { content: '# Edited' },
      AUTHOR,
    );
    const reopened = await activeRun(harness, initiativeId, 'brief');

    const submitted = await harness.service.submitPackage(reopened.id, [edited.id], AUTHOR);
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      REVIEWER,
    );

    expect(await summary()).toEqual({
      runs: ['brief#1:approved', 'brief#2:approved'],
      status: 'awaiting_stage',
      stage: 'requirements-analysis',
    });
    expect(await verifyAuditChain(harness.db.pool)).toMatchObject({ ok: true });
  });

  it('refuses to reopen an older approved attempt', async () => {
    await start();
    const approved = await approve('brief');
    const artifactId = await artifactOf(approved.versionId);
    await harness.service.saveVersion(artifactId, { content: '# First edit' }, AUTHOR);
    const reopened = await activeRun(harness, initiativeId, 'brief');
    const again = /** @type {{ id: string }} */ (
      reopened.artifacts.find((a) => a.type === 'feature-hypothesis')
    );
    const second = await harness.service.saveVersion(again.id, { content: '# Second' }, AUTHOR);
    const submitted = await harness.service.submitPackage(reopened.id, [second.id], AUTHOR);
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      REVIEWER,
    );

    await expect(
      harness.service.saveVersion(artifactId, { content: '# Stale' }, AUTHOR),
    ).rejects.toThrow(/latest attempt/);
  });
});

describe('reopening with later stages (three-stage fixture)', () => {
  const LEAD = ['lead'];

  it('flags the later run upstream changed, then supersedes it and restarts it on re-approval', async () => {
    await start({ stagesDir: THREE_STAGES });
    const alpha = await approve('alpha', LEAD);
    expect((await summary()).runs).toEqual(['alpha#1:approved', 'beta#1:active']);

    const edited = await harness.service.saveVersion(
      await artifactOf(alpha.versionId),
      { content: '# Alpha, edited' },
      AUTHOR,
    );

    expect(await summary()).toEqual({
      runs: ['alpha#1:approved', 'beta#1:upstream_changed', 'alpha#2:active'],
      status: 'active',
      stage: 'alpha',
    });
    await expect(draftAndSubmit(harness, initiativeId, 'beta')).rejects.toThrow(/No active beta/);

    const reopened = await activeRun(harness, initiativeId, 'alpha');
    const submitted = await harness.service.submitPackage(reopened.id, [edited.id], AUTHOR);
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      withRoles(REVIEWER, LEAD),
    );

    expect((await summary()).runs).toEqual([
      'alpha#1:approved',
      'beta#1:superseded',
      'alpha#2:approved',
      'beta#2:active',
    ]);
    expect((await activeRun(harness, initiativeId, 'beta')).inputPackageId).toBe(submitted.id);
  });

  it('refuses to reopen a stage of a cancelled Initiative', async () => {
    await start({ stagesDir: THREE_STAGES });
    const alpha = await approve('alpha', LEAD);
    const beta = await draftAndSubmit(harness, initiativeId, 'beta');
    await harness.service.decide(
      /** @type {string} */ (beta.gateRunId),
      { outcome: 'reject', packageHash: beta.packageHash },
      withRoles(REVIEWER, LEAD),
    );

    await expect(
      harness.service.saveVersion(await artifactOf(alpha.versionId), { content: '# X' }, AUTHOR),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await summary()).status).toBe('cancelled');
  });
});
