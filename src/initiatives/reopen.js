// @ts-check
// Editing an artifact of an approved stage run reopens its review (MVP acceptance criterion):
// a new attempt of the stage carries over the approved versions, takes the edit, and waits for
// the person to submit it again. The Phase 01-style rule `reopenPlan` decides what is affected.
import { InvalidTransitionError } from '../errors/index.js';
import { reopenPlan } from '../workflow/index.js';
import { audit, updateInitiative } from './context.js';
import { queueNotification } from './notify.js';
import { stageByKey } from './plan.js';
import { startStageRun } from './stage-runs.js';
import { insertVersion } from './versions.js';

/** @import { Actor, InitiativeRow, WorkflowDeps } from './context.js' */
/** @import { NewVersion, VersionView } from './versions.js' */

/**
 * @typedef {object} ReopenEdit
 * @property {InitiativeRow} initiative The locked Initiative.
 * @property {string} stageRunId The approved stage run the edited artifact belongs to.
 * @property {string} artifactId The edited artifact (in the approved run).
 * @property {Omit<NewVersion, 'artifactId' | 'initiativeId'>} version The edit to save.
 */

/**
 * Reopen an approved stage run with a person's edit, inside the caller's workflow transaction
 * (the Initiative is locked). The previous attempt stays approved; the new attempt holds a copy
 * of every artifact's latest version, then the edit as the next version of the edited artifact.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Actor} actor Who edited.
 * @param {ReopenEdit} edit What was edited.
 * @returns {Promise<VersionView>} The saved edit, in the new attempt's artifact.
 * @throws {InvalidTransitionError} When the Initiative is cancelled, or the run is not the latest
 *   approved attempt of its stage.
 */
export async function reopenWithEdit(tx, deps, actor, edit) {
  const { initiative, stageRunId, artifactId } = edit;
  if (initiative.status === 'cancelled') {
    throw new InvalidTransitionError('A cancelled Initiative cannot be reopened');
  }
  const { rows: runs } = await tx.query(
    `SELECT id, stage_key AS "stageKey", attempt, state, input_package_id
     FROM stage_runs WHERE initiative_id = $1`,
    [initiative.id],
  );
  const plan = reopenPlan(deps.stages, runs, stageRunId);
  await flagUpstreamChanged(tx, deps, actor, initiative.id, plan.upstreamChanged);
  const previous = runs.find((run) => run.id === stageRunId);
  const reopened = await startStageRun(tx, deps, actor, {
    initiative,
    stage: stageByKey(deps.stages, plan.stageKey),
    inputPackageId: previous.input_package_id,
    draft: false,
  });
  const copies = await carryOver(tx, deps, actor, {
    initiativeId: initiative.id,
    from: stageRunId,
    to: reopened.id,
  });
  const saved = await insertVersion(tx, deps, actor, {
    ...edit.version,
    artifactId: /** @type {string} */ (copies.get(artifactId)),
    initiativeId: initiative.id,
  });
  await updateInitiative(tx, deps, initiative.id, {
    status: 'active',
    currentStageKey: plan.stageKey,
  });
  audit(
    tx,
    deps,
    actor,
    'stage_run.reopened',
    { type: 'stage_run', id: reopened.id },
    initiative.id,
    {
      stageKey: plan.stageKey,
      attempt: reopened.attempt,
      previousStageRunId: stageRunId,
      artifactId,
      newArtifactId: saved.artifactId,
      versionId: saved.id,
      versionNumber: saved.number,
      upstreamChanged: plan.upstreamChanged,
    },
  );
  await queueNotification(tx, deps, {
    kind: 'stage_reopened',
    initiativeId: initiative.id,
    stageKey: plan.stageKey,
    actor,
    eventId: reopened.id,
  });
  return saved;
}

/**
 * Flag later runs that depended on the reopened stage; they wait until it is approved again.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Actor} actor Who reopened.
 * @param {string} initiativeId Initiative ID.
 * @param {string[]} runIds Runs to flag.
 * @returns {Promise<void>}
 */
async function flagUpstreamChanged(tx, deps, actor, initiativeId, runIds) {
  if (runIds.length === 0) {
    return;
  }
  await tx.query(`UPDATE stage_runs SET state = 'upstream_changed' WHERE id = ANY($1)`, [runIds]);
  for (const id of runIds) {
    audit(tx, deps, actor, 'stage_run.upstream_changed', { type: 'stage_run', id }, initiativeId);
  }
}

/**
 * Copy every artifact of the approved run into the new attempt, with its latest version. Outputs
 * reuse the artifacts `startStageRun` made; supplied inputs (the request) get new ones. A copy
 * keeps its content, hash and original author, and names the version it came from, so it never
 * counts as the reopener's edit.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Actor} actor Who reopened (recorded on the audit events).
 * @param {{ initiativeId: string, from: string, to: string }} runs The Initiative and both runs.
 * @returns {Promise<Map<string, string>>} Old artifact ID → new artifact ID.
 */
async function carryOver(tx, deps, actor, { initiativeId, from, to }) {
  const { rows: artifacts } = await tx.query(
    `SELECT a.id, a.type, a.title,
       (SELECT n.id FROM artifacts n WHERE n.stage_run_id = $2 AND n.type = a.type) AS new_id
     FROM artifacts a WHERE a.stage_run_id = $1 ORDER BY a.type`,
    [from, to],
  );
  /** @type {Map<string, string>} */
  const mapping = new Map();
  for (const artifact of artifacts) {
    const newId = artifact.new_id ?? (await copyArtifact(tx, initiativeId, to, artifact));
    mapping.set(artifact.id, newId);
    const { rows: copied } = await tx.query(
      `INSERT INTO artifact_versions (artifact_id, number, content_key, content_hash, format,
         created_by_type, created_by_id, source_version_ids, created_at)
       SELECT $1, 1, v.content_key, v.content_hash, v.format, v.created_by_type, v.created_by_id,
         ARRAY[v.id], $3
       FROM artifact_versions v WHERE v.artifact_id = $2 ORDER BY v.number DESC LIMIT 1
       RETURNING id, source_version_ids`,
      [newId, artifact.id, deps.now()],
    );
    if (copied.length > 0) {
      audit(
        tx,
        deps,
        actor,
        'version.carried_over',
        { type: 'artifact_version', id: copied[0].id },
        initiativeId,
        {
          artifactId: newId,
          fromVersionId: copied[0].source_version_ids[0],
        },
      );
    }
  }
  return mapping;
}

/**
 * Create an artifact like one of the approved run's supplied inputs, in the new attempt.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {string} initiativeId Initiative ID.
 * @param {string} stageRunId New attempt.
 * @param {{ type: string, title: string }} artifact The input to copy.
 * @returns {Promise<string>} The new artifact's ID.
 */
async function copyArtifact(tx, initiativeId, stageRunId, artifact) {
  const { rows } = await tx.query(
    `INSERT INTO artifacts (initiative_id, stage_run_id, type, title) VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [initiativeId, stageRunId, artifact.type, artifact.title],
  );
  return rows[0].id;
}
