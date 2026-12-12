// @ts-check
// Trial feedback (Phase 05, section E): product owners rate each agent draft, and the trial
// summary shows, per Initiative, how useful the draft was and what it took to approve it.
import { InvalidTransitionError, NotFoundError } from '../errors/index.js';
import { audit, lockInitiative, workflowTransaction } from './context.js';

/** @import { Actor, WorkflowDeps } from './context.js' */

/** The three ratings, from most to least useful. */
export const DRAFT_RATINGS = /** @type {const} */ (['useful', 'partly_useful', 'not_useful']);

/** @typedef {typeof DRAFT_RATINGS[number]} DraftRatingValue */

/**
 * @typedef {object} DraftRating
 * @property {string} agentRunId The rated run.
 * @property {DraftRatingValue} rating How useful the draft was.
 * @property {string | null} comment Optional comment.
 * @property {string} updatedAt ISO timestamp of the last change.
 */

/**
 * Rate an agent's draft, or change an earlier rating: one rating per person per run. Only a run
 * that produced a draft can be rated. The audit event records the rating, the earlier one and
 * whether there is a comment; never the comment text.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Actor} actor Who rates.
 * @param {string} agentRunId The run.
 * @param {{ rating: DraftRatingValue, comment?: string }} input The rating.
 * @returns {Promise<DraftRating>} The stored rating.
 * @throws {NotFoundError} When the run does not exist.
 * @throws {InvalidTransitionError} When the run produced no draft.
 */
export async function rateDraft(deps, actor, agentRunId, input) {
  const { rows } = await deps.pool.query(
    `SELECT r.initiative_id, a.status FROM agent_runs a JOIN stage_runs r ON r.id = a.stage_run_id
     WHERE a.id = $1`,
    [agentRunId],
  );
  if (rows.length === 0) {
    throw new NotFoundError('Agent run not found');
  }
  if (rows[0].status !== 'succeeded') {
    throw new InvalidTransitionError(
      `Only a finished draft can be rated; this run is ${rows[0].status}`,
    );
  }
  const initiativeId = rows[0].initiative_id;
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, initiativeId);
    const previous = await tx.query(
      'SELECT rating FROM draft_ratings WHERE agent_run_id = $1 AND rater_id = $2',
      [agentRunId, actor.id],
    );
    const now = deps.now();
    const comment = input.comment ?? null;
    const { rows: saved } = await tx.query(
      `INSERT INTO draft_ratings (agent_run_id, initiative_id, rater_id, rating, comment,
         created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (agent_run_id, rater_id)
       DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = $6
       RETURNING rating, comment, updated_at`,
      [agentRunId, initiativeId, actor.id, input.rating, comment, now],
    );
    audit(tx, deps, actor, 'draft.rated', { type: 'agent_run', id: agentRunId }, initiativeId, {
      rating: input.rating,
      previousRating: previous.rows[0]?.rating ?? null,
      hasComment: comment !== null,
    });
    return {
      agentRunId,
      rating: saved[0].rating,
      comment: saved[0].comment,
      updatedAt: saved[0].updated_at.toISOString(),
    };
  });
}

/**
 * @typedef {object} TrialInitiative
 * @property {string} id Initiative ID.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {DraftRatingValue | null} rating The most recent rating of any of its drafts.
 * @property {number} ratings How many ratings its drafts have.
 * @property {number} humanEdits Versions people saved after the agent first ran and before the
 *   first approval (until then, all since the agent first ran). The request itself, saved when
 *   the Initiative was created, is not an edit.
 * @property {number} changeRounds Decisions that requested changes.
 * @property {number | null} msToApproval Time from the request to its first approved stage.
 * @property {number} tokens Input and output tokens over all its agent runs.
 * @property {number} costUsd Cost of all its agent runs, in US dollars.
 */

/**
 * @typedef {object} TrialSummary
 * @property {TrialInitiative[]} initiatives Initiatives an agent drafted for, oldest first.
 * @property {{ initiatives: number, rated: number, useful: number }} totals How many there are,
 *   how many are rated, and how many were rated "useful starting point".
 */

/**
 * The trial summary: per Initiative an agent drafted for, its rating and what approving it took.
 * @param {WorkflowDeps} deps Dependencies.
 * @returns {Promise<TrialSummary>} The summary.
 */
export async function trialSummary(deps) {
  const { rows } = await deps.pool.query(
    `SELECT i.id, i.key, i.title, i.created_at, f.approved_at,
       (SELECT r.rating FROM draft_ratings r WHERE r.initiative_id = i.id
        ORDER BY r.updated_at DESC, r.id DESC LIMIT 1) AS rating,
       (SELECT count(*)::int FROM draft_ratings r WHERE r.initiative_id = i.id) AS ratings,
       (SELECT count(*)::int FROM artifact_versions v JOIN artifacts a ON a.id = v.artifact_id
        WHERE a.initiative_id = i.id AND v.created_by_type = 'user'
          AND v.created_at >= u.first_run_at
          AND (f.approved_at IS NULL OR v.created_at <= f.approved_at)) AS human_edits,
       (SELECT count(*)::int FROM decisions d JOIN gate_runs g ON g.id = d.gate_run_id
        JOIN step_runs s ON s.id = g.step_run_id JOIN stage_runs sr ON sr.id = s.stage_run_id
        WHERE sr.initiative_id = i.id AND d.outcome = 'request_changes') AS change_rounds,
       u.tokens, u.cost_usd
     FROM initiatives i
     CROSS JOIN LATERAL (SELECT min(completed_at) AS approved_at FROM stage_runs
       WHERE initiative_id = i.id AND state = 'approved') f
     JOIN LATERAL (SELECT coalesce(sum(a.tokens_in + a.tokens_out), 0)::int AS tokens,
         coalesce(sum(a.cost_usd), 0) AS cost_usd, count(*) AS runs,
         min(a.created_at) AS first_run_at
       FROM agent_runs a JOIN stage_runs sr ON sr.id = a.stage_run_id
       WHERE sr.initiative_id = i.id) u ON u.runs > 0
     ORDER BY i.created_at, i.id`,
  );
  const initiatives = rows.map((row) => ({
    id: row.id,
    key: row.key,
    title: row.title,
    rating: row.rating,
    ratings: row.ratings,
    humanEdits: row.human_edits,
    changeRounds: row.change_rounds,
    msToApproval:
      row.approved_at === null ? null : row.approved_at.getTime() - row.created_at.getTime(),
    tokens: row.tokens,
    costUsd: Number(row.cost_usd),
  }));
  return {
    initiatives,
    totals: {
      initiatives: initiatives.length,
      rated: initiatives.filter((each) => each.rating !== null).length,
      useful: initiatives.filter((each) => each.rating === 'useful').length,
    },
  };
}
