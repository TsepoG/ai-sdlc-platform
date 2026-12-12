// @ts-check
import { diffLines } from 'diff';
import { NotFoundError, ValidationError } from '../errors/index.js';
import { can } from '../workflow/index.js';
import { AUTHOR_NAME, getVersion, toVersionView } from './versions.js';

/** @import { Principal, WorkflowDeps } from './context.js' */
/** @import { VersionView } from './versions.js' */
/** @import { PermissionMatrix } from '../workflow/index.js' */

/** Give up comparing two versions that differ in more than this many lines. */
const MAX_DIFF_EDITS = 5000;

/**
 * @typedef {object} InitiativeSummary
 * @property {string} id Initiative ID.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string} status Status.
 * @property {string} currentStageKey Current stage.
 * @property {{ key: string, type: string, state: string } | null} currentStep The step under way
 *   in the current stage's active run, if any.
 * @property {string} updatedAt ISO timestamp.
 */

/**
 * @typedef {object} InitiativePage
 * @property {InitiativeSummary[]} items Initiatives, most recently updated first.
 * @property {number} total How many there are in all.
 * @property {number} limit Page size.
 * @property {number} offset How many were skipped.
 */

/**
 * List Initiatives, most recently updated first.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {{ limit: number, offset: number }} page Page size and offset.
 * @returns {Promise<InitiativePage>} The page.
 */
export async function listInitiatives(deps, { limit, offset }) {
  const { rows } = await deps.pool.query(
    `SELECT i.id, i.key, i.title, i.status, i.current_stage_key, i.updated_at,
         step.step_key, step.step_type, step.state AS step_state, count(*) OVER () AS total
       FROM initiatives i
       LEFT JOIN stage_runs r ON r.initiative_id = i.id AND r.stage_key = i.current_stage_key
         AND r.state = 'active'
       LEFT JOIN LATERAL (SELECT step_key, step_type, state FROM step_runs
                          WHERE stage_run_id = r.id AND state IN ('running', 'waiting', 'paused')
                          ORDER BY cycle DESC, position LIMIT 1) step ON true
       ORDER BY i.updated_at DESC, i.id
       LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  const total = rows.length > 0 ? Number(rows[0].total) : await countInitiatives(deps);
  return {
    items: rows.map((row) => ({
      id: row.id,
      key: row.key,
      title: row.title,
      status: row.status,
      currentStageKey: row.current_stage_key,
      currentStep:
        row.step_key === null
          ? null
          : { key: row.step_key, type: row.step_type, state: row.step_state },
      updatedAt: row.updated_at.toISOString(),
    })),
    total,
    limit,
    offset,
  };
}

/**
 * How many Initiatives there are (for a page past the end, which has no rows to count from).
 * @param {WorkflowDeps} deps Dependencies.
 * @returns {Promise<number>} The count.
 */
async function countInitiatives(deps) {
  const { rows } = await deps.pool.query('SELECT count(*)::int AS n FROM initiatives');
  return rows[0].n;
}

/**
 * @typedef {object} Inbox
 * @property {{ gateRunId: string, initiativeId: string, initiativeKey: string, title: string, stageKey: string, approverRole: string, packageHash: string, dueAt: string | null }[]} gates
 *   Open gates waiting for one of the person's roles, oldest first.
 * @property {{ questionId: string, text: string, versionId: string, initiativeId: string, initiativeKey: string, title: string, createdAt: string }[]} questions
 *   Open blocking questions on Initiatives they raised or wrote a version of.
 * @property {{ stepRunId: string, stageRunId: string, initiativeId: string, initiativeKey: string, title: string, stageKey: string }[]} pausedSteps
 *   Drafting steps paused after an agent failure, where they may re-run the agent.
 */

/**
 * What is waiting for a person.
 * @param {WorkflowDeps & { permissions: PermissionMatrix }} deps Dependencies and the matrix.
 * @param {Principal} principal Who is asking.
 * @returns {Promise<Inbox>} Their inbox.
 */
export async function getInbox(deps, principal) {
  const gates = await deps.pool.query(
    `SELECT g.id, g.approver_role, g.due_at, p.package_hash, r.stage_key, i.id AS initiative_id,
         i.key, i.title
       FROM gate_runs g JOIN review_packages p ON p.id = g.package_id
       JOIN stage_runs r ON r.id = p.stage_run_id JOIN initiatives i ON i.id = r.initiative_id
       WHERE g.state = 'open' AND g.approver_role = ANY($1::text[])
       ORDER BY g.opened_at, g.id`,
    [principal.roles],
  );
  const questions = await deps.pool.query(
    `SELECT q.id, q.text, q.version_id, q.created_at, i.id AS initiative_id, i.key, i.title
       FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
       JOIN artifacts a ON a.id = v.artifact_id JOIN initiatives i ON i.id = a.initiative_id
       WHERE q.status = 'open' AND q.blocking
         AND (i.requester_id = $1 OR EXISTS (
           SELECT 1 FROM artifact_versions mine JOIN artifacts ma ON ma.id = mine.artifact_id
           WHERE ma.initiative_id = i.id AND mine.created_by_id = $1))
       ORDER BY q.created_at, q.id`,
    [principal.id],
  );
  const paused = await deps.pool.query(
    `SELECT s.id, s.stage_run_id, r.stage_key, i.id AS initiative_id, i.key, i.title,
         i.requester_id
       FROM step_runs s JOIN stage_runs r ON r.id = s.stage_run_id
       JOIN initiatives i ON i.id = r.initiative_id
       WHERE s.state = 'paused' ORDER BY i.key, s.id`,
  );
  return {
    gates: gates.rows.map((row) => ({
      gateRunId: row.id,
      initiativeId: row.initiative_id,
      initiativeKey: row.key,
      title: row.title,
      stageKey: row.stage_key,
      approverRole: row.approver_role,
      packageHash: row.package_hash,
      dueAt: row.due_at?.toISOString() ?? null,
    })),
    questions: questions.rows.map((row) => ({
      questionId: row.id,
      text: row.text,
      versionId: row.version_id,
      initiativeId: row.initiative_id,
      initiativeKey: row.key,
      title: row.title,
      createdAt: row.created_at.toISOString(),
    })),
    pausedSteps: paused.rows
      .filter((row) =>
        can(deps.permissions, 'agent.rerun', principal.roles, {
          creator: row.requester_id === principal.id,
          stage: row.stage_key,
        }),
      )
      .map((row) => ({
        stepRunId: row.id,
        stageRunId: row.stage_run_id,
        initiativeId: row.initiative_id,
        initiativeKey: row.key,
        title: row.title,
        stageKey: row.stage_key,
      })),
  };
}

/**
 * @typedef {object} VersionHistory
 * @property {string} artifactId Artifact.
 * @property {string} type Artifact type, e.g. `nfrs`.
 * @property {string} title Artifact title.
 * @property {string} initiativeId Its Initiative.
 * @property {string} requesterId Who raised the Initiative.
 * @property {string} stageKey Stage the artifact belongs to.
 * @property {string} stageRunState Its stage run's state; an active run takes new versions.
 * @property {boolean} reopensReview Saving a version reopens review: the run is the latest
 *   approved attempt of its stage, and the Initiative is not cancelled.
 * @property {(VersionView & { createdByName: string | null })[]} versions Oldest first, with each
 *   author's name when a signed-in person wrote it.
 */

/**
 * An artifact's versions, oldest first, without their content.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} artifactId Artifact ID.
 * @returns {Promise<VersionHistory>} Its history.
 * @throws {NotFoundError} When the artifact does not exist.
 */
export async function listVersions(deps, artifactId) {
  const artifact = await deps.pool.query(
    `SELECT a.type, a.title, a.initiative_id, i.requester_id, r.stage_key, r.state,
         (r.state = 'approved' AND i.status <> 'cancelled' AND NOT EXISTS (
           SELECT 1 FROM stage_runs later WHERE later.initiative_id = r.initiative_id
             AND later.stage_key = r.stage_key AND later.attempt > r.attempt)) AS reopens_review
       FROM artifacts a JOIN stage_runs r ON r.id = a.stage_run_id
       JOIN initiatives i ON i.id = a.initiative_id WHERE a.id = $1`,
    [artifactId],
  );
  if (artifact.rows.length === 0) {
    throw new NotFoundError('Artifact not found');
  }
  const { rows } = await deps.pool.query(
    `SELECT v.id, v.artifact_id, v.number, v.content_hash, v.format, v.created_by_type,
         v.created_by_id, v.source_version_ids, v.created_at, ${AUTHOR_NAME} AS created_by_name
       FROM artifact_versions v WHERE v.artifact_id = $1 ORDER BY v.number`,
    [artifactId],
  );
  const found = artifact.rows[0];
  return {
    artifactId,
    type: found.type,
    title: found.title,
    initiativeId: found.initiative_id,
    requesterId: found.requester_id,
    stageKey: found.stage_key,
    stageRunState: found.state,
    reopensReview: found.reopens_review,
    versions: rows.map((row) => ({ ...toVersionView(row), createdByName: row.created_by_name })),
  };
}

/**
 * @typedef {object} VersionDiff
 * @property {string} artifactId The artifact both versions belong to.
 * @property {{ id: string, number: number }} from The version compared from.
 * @property {{ id: string, number: number }} to The version compared to.
 * @property {{ change: 'same' | 'added' | 'removed', text: string }[]} parts The line diff, in
 *   order; each part is one or more whole lines.
 */

/**
 * What a diff part did.
 * @param {import('diff').Change} change A part of the diff.
 * @returns {'same' | 'added' | 'removed'} Its kind.
 */
function changeKind(change) {
  if (change.added) {
    return 'added';
  }
  return change.removed ? 'removed' : 'same';
}

/**
 * A line diff of two versions of the same artifact, computed on the server.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} fromId Version to compare from.
 * @param {string} toId Version to compare to.
 * @returns {Promise<VersionDiff>} The diff.
 * @throws {NotFoundError} When either version does not exist.
 * @throws {ValidationError} When they belong to different artifacts, or differ too much to show.
 */
export async function diffVersions(deps, fromId, toId) {
  const [from, to] = await Promise.all([getVersion(deps, fromId), getVersion(deps, toId)]);
  if (from.artifactId !== to.artifactId) {
    throw new ValidationError('Only two versions of the same artifact can be compared');
  }
  const changes = diffLines(from.content, to.content, { maxEditLength: MAX_DIFF_EDITS });
  if (changes === undefined) {
    throw new ValidationError('These versions differ too much to compare line by line');
  }
  return {
    artifactId: from.artifactId,
    from: { id: from.id, number: from.number },
    to: { id: to.id, number: to.number },
    parts: changes.map((change) => ({
      change: changeKind(change),
      text: change.value,
    })),
  };
}
