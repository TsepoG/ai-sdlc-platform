// @ts-check
// The Initiative's history for people: its audit events a page at a time (newest first, with the
// actor's name), a check that the audit chain is intact, and each agent run's details.
import { AUDIT_COLUMNS, toStoredEvent, verifyAuditChain } from '../audit/index.js';
import { NotFoundError } from '../errors/index.js';

/** @import { AuditRow, ChainVerification, StoredAuditEvent } from '../audit/index.js' */
/** @import { WorkflowDeps } from './context.js' */

/**
 * @typedef {object} TimelinePageQuery
 * @property {number} limit Events per page.
 * @property {string} [before] Sequence number to page back from (exclusive).
 */

/**
 * @typedef {StoredAuditEvent & { actorName: string | null }} TimelineEvent
 *   An audit event, with the actor's display name when a signed-in person acted.
 */

/**
 * @typedef {object} TimelinePage
 * @property {TimelineEvent[]} events Newest first.
 * @property {string | null} nextBefore Pass as `before` for the next (older) page; null at the end.
 */

/**
 * @typedef {object} AgentRunDetails
 * @property {string} id Agent run ID.
 * @property {string} stageRunId Stage run it drafted for.
 * @property {string} stageKey Its stage.
 * @property {number} attempt Its attempt.
 * @property {string} status `queued`, `running`, `succeeded`, `failed` or `superseded`.
 * @property {string} provider Model provider.
 * @property {string} model Model ID.
 * @property {string} templateVersion Prompt template version, e.g. `brief/v1`.
 * @property {number | null} tokensIn Input tokens.
 * @property {number | null} tokensOut Output tokens.
 * @property {number | null} costUsd Cost in US dollars.
 * @property {number | null} durationMs How long it took.
 * @property {string | null} errorCode Reason code when it failed.
 * @property {string} createdAt ISO timestamp.
 * @property {{ rating: string, comment: string | null } | null} myRating The caller's rating of
 *   its draft, if they rated it.
 */

/**
 * Refuse an unknown Initiative.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @returns {Promise<void>}
 * @throws {NotFoundError} When it does not exist.
 */
async function assertInitiative(deps, initiativeId) {
  const { rows } = await deps.pool.query('SELECT 1 FROM initiatives WHERE id = $1', [initiativeId]);
  if (rows.length === 0) {
    throw new NotFoundError('Initiative not found');
  }
}

/**
 * One page of the Initiative's audit events, newest first. Pages are keyed by sequence number,
 * so events appended meanwhile never shift a page.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @param {TimelinePageQuery} query Page size and where to start.
 * @returns {Promise<TimelinePage>} The page.
 * @throws {NotFoundError} When the Initiative does not exist.
 */
export async function getTimelinePage(deps, initiativeId, { limit, before }) {
  await assertInitiative(deps, initiativeId);
  const { rows } = await deps.pool.query(
    `SELECT ${AUDIT_COLUMNS},
       (SELECT u.display_name FROM users u
        WHERE e.actor_type = 'user' AND u.id::text = e.actor_id) AS actor_name
     FROM audit_events e
     WHERE initiative_id = $1 AND ($2::bigint IS NULL OR seq < $2::bigint)
     ORDER BY seq DESC LIMIT $3`,
    [initiativeId, before ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  return {
    events: page.map((row) => ({
      ...toStoredEvent(/** @type {AuditRow} */ (row)),
      actorName: row.actor_name,
    })),
    nextBefore: rows.length > limit ? String(page.at(-1).seq) : null,
  };
}

/**
 * Check the audit chain for an Initiative's history: the whole chain is recomputed, and its
 * events are counted.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @returns {Promise<ChainVerification>} `{ ok, checked, firstBreak? }`.
 * @throws {NotFoundError} When the Initiative does not exist.
 */
export async function verifyTimeline(deps, initiativeId) {
  await assertInitiative(deps, initiativeId);
  return verifyAuditChain(deps.pool, { initiativeId });
}

/**
 * Every agent run of the Initiative, newest first, with what it used and what it cost.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @param {string} raterId Who is asking, for their own ratings.
 * @returns {Promise<AgentRunDetails[]>} Agent runs.
 * @throws {NotFoundError} When the Initiative does not exist.
 */
export async function listAgentRuns(deps, initiativeId, raterId) {
  await assertInitiative(deps, initiativeId);
  const { rows } = await deps.pool.query(
    `SELECT a.id, a.stage_run_id, r.stage_key, r.attempt, a.status, a.provider, a.model,
       a.template_version, a.tokens_in, a.tokens_out, a.cost_usd, a.duration_ms, a.error_code,
       a.created_at, d.rating, d.comment
     FROM agent_runs a JOIN stage_runs r ON r.id = a.stage_run_id
     LEFT JOIN draft_ratings d ON d.agent_run_id = a.id AND d.rater_id = $2
     WHERE r.initiative_id = $1 ORDER BY a.created_at DESC, a.id DESC`,
    [initiativeId, raterId],
  );
  return rows.map((row) => ({
    id: row.id,
    stageRunId: row.stage_run_id,
    stageKey: row.stage_key,
    attempt: row.attempt,
    status: row.status,
    provider: row.provider,
    model: row.model,
    templateVersion: row.template_version,
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    durationMs: row.duration_ms,
    errorCode: row.error_code,
    createdAt: row.created_at.toISOString(),
    myRating: row.rating === null ? null : { rating: row.rating, comment: row.comment },
  }));
}
