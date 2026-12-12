// @ts-check
import { assertCan } from '../workflow/index.js';

/** @import { Principal, WorkflowDeps } from './context.js' */
/** @import { PermissionAction, PermissionContext, PermissionMatrix } from '../workflow/index.js' */

/**
 * What an action is aimed at, for conditional entries of the permission matrix: who created its
 * Initiative and which stage it belongs to.
 * @typedef {{ stageRun: string } | { artifact: string } | { version: string } | { question: string }} PermissionTarget
 */

/**
 * The query that finds a target's Initiative requester and stage. Each is fixed SQL with one
 * parameter: the target's ID.
 */
const TARGET_QUERIES = Object.freeze({
  stageRun: `SELECT i.requester_id, sr.stage_key FROM stage_runs sr
     JOIN initiatives i ON i.id = sr.initiative_id WHERE sr.id = $1`,
  artifact: `SELECT i.requester_id, sr.stage_key FROM artifacts a
     JOIN stage_runs sr ON sr.id = a.stage_run_id
     JOIN initiatives i ON i.id = a.initiative_id WHERE a.id = $1`,
  version: `SELECT i.requester_id, sr.stage_key FROM artifact_versions v
     JOIN artifacts a ON a.id = v.artifact_id
     JOIN stage_runs sr ON sr.id = a.stage_run_id
     JOIN initiatives i ON i.id = a.initiative_id WHERE v.id = $1`,
  question: `SELECT i.requester_id, sr.stage_key FROM open_questions q
     JOIN artifact_versions v ON v.id = q.version_id
     JOIN artifacts a ON a.id = v.artifact_id
     JOIN stage_runs sr ON sr.id = a.stage_run_id
     JOIN initiatives i ON i.id = a.initiative_id WHERE q.id = $1`,
});

/**
 * Facts about a target for the permission check. A target that does not exist has none, so only
 * unconditional entries can allow the action; the operation itself then reports it as not found.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Principal} principal Who is acting.
 * @param {PermissionTarget} target What the action is aimed at.
 * @returns {Promise<PermissionContext>} Whether they created its Initiative, and its stage.
 */
async function targetContext(deps, principal, target) {
  const [[kind, id]] = Object.entries(target);
  const { rows } = await deps.pool.query(
    TARGET_QUERIES[/** @type {keyof typeof TARGET_QUERIES} */ (kind)],
    [id],
  );
  if (rows.length === 0) {
    return {};
  }
  return { creator: rows[0].requester_id === principal.id, stage: rows[0].stage_key };
}

/**
 * Throw unless the principal may take an action. Without a target, only unconditional entries
 * can allow it.
 * @param {WorkflowDeps & { permissions: PermissionMatrix }} deps Dependencies and the matrix.
 * @param {Principal} principal Who is acting, with their roles.
 * @param {PermissionAction} action Action.
 * @param {PermissionTarget} [target] What it is aimed at.
 * @returns {Promise<void>} Resolves when allowed.
 * @throws {import('../errors/index.js').NotAuthorisedError} When it is not.
 */
export async function authorise(deps, principal, action, target) {
  const context = target === undefined ? {} : await targetContext(deps, principal, target);
  assertCan(deps.permissions, action, principal.roles, context);
}
