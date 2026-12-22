// @ts-check
// What happens to a stage run's questions when its agent drafts again: repeats are kept rather
// than asked twice, detail is deferred to the next stage, and questions the new draft dropped are
// superseded. An agent never closes a blocking question or one a person raised.
import { audit } from './context.js';
import { insertOpenQuestion } from './questions.js';

/** @import { DraftQuestion, UnansweredQuestion } from '../ai/index.js' */
/** @import { Actor, WorkflowDeps } from './context.js' */

/**
 * @typedef {object} ExistingQuestion
 * @property {string} id Question.
 * @property {string} text Its text.
 * @property {boolean} blocking Whether it blocks submission.
 * @property {'open' | 'deferred' | 'answered'} status `answered` only when a person answered it
 *   while the agent was drafting.
 * @property {boolean} byAgent Whether an agent raised it.
 */

/**
 * @typedef {object} QuestionPlan
 * @property {Array<DraftQuestion & { position: number }>} insert Questions to add.
 * @property {Array<{ id: string, position: number }>} keep Questions asked again, with their new order.
 * @property {Array<{ id: string, position: number }>} defer Open questions to defer.
 * @property {string[]} supersede Questions to supersede.
 */

/**
 * The text two questions are compared by: case and spacing are ignored.
 * @param {string} text Question.
 * @returns {string} Comparison key.
 */
function keyOf(text) {
  return text.replaceAll(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The drafted questions once each. When a draft asks the same thing twice, the stronger form
 * wins: blocking, then open, then deferred.
 * @param {ReadonlyArray<DraftQuestion>} drafted Drafted questions, most important first.
 * @returns {Map<string, DraftQuestion & { position: number }>} Questions by key.
 */
function uniqueQuestions(drafted) {
  /** @type {(question: DraftQuestion) => number} */
  const strength = (question) => {
    if (question.blocking) {
      return 2;
    }
    return question.deferred === true ? 0 : 1;
  };
  /** @type {Map<string, DraftQuestion & { position: number }>} */
  const unique = new Map();
  for (const [index, question] of drafted.entries()) {
    const key = keyOf(question.text);
    const seen = unique.get(key);
    if (seen === undefined || strength(question) > strength(seen)) {
      unique.set(key, { ...question, position: index + 1 });
    }
  }
  return unique;
}

/**
 * What to do with an existing question that the new draft asks again.
 * @param {ExistingQuestion} existing Existing question.
 * @param {DraftQuestion} again The drafted one.
 * @returns {'keep' | 'defer' | 'replace' | 'add'} Keep it; defer it; supersede it and add the
 *   drafted one; or leave it and add the drafted one.
 */
function repeatAction(existing, again) {
  const strengthened =
    (again.blocking && !existing.blocking) ||
    (existing.status === 'deferred' && again.deferred !== true);
  if (existing.status === 'answered') {
    return 'keep';
  }
  if (strengthened) {
    return existing.byAgent ? 'replace' : 'add';
  }
  const deferrable = existing.status === 'open' && !existing.blocking && existing.byAgent;
  return again.deferred === true && deferrable ? 'defer' : 'keep';
}

/**
 * Plan a draft's questions against the ones the stage run already has. Pure.
 * @param {ReadonlyArray<ExistingQuestion>} existing Unanswered questions, and any answered while
 *   the agent was drafting.
 * @param {ReadonlyArray<DraftQuestion>} drafted The draft's questions, most important first.
 * @param {boolean} replaces Whether the draft replaces the agent's earlier non-blocking questions.
 * @returns {QuestionPlan} What to add, keep, defer and supersede.
 */
export function planQuestions(existing, drafted, replaces) {
  const wanted = uniqueQuestions(drafted);
  /** @type {QuestionPlan} */
  const plan = { insert: [], keep: [], defer: [], supersede: [] };
  /** @type {Set<string>} */
  const settled = new Set();
  for (const question of existing) {
    const key = keyOf(question.text);
    const again = wanted.get(key);
    if (again === undefined) {
      if (replaces && question.byAgent && !question.blocking && question.status !== 'answered') {
        plan.supersede.push(question.id);
      }
      continue;
    }
    const action = repeatAction(question, again);
    if (action === 'replace') {
      plan.supersede.push(question.id);
    } else if (action !== 'add') {
      plan[action].push({ id: question.id, position: again.position });
      settled.add(key);
    }
  }
  plan.insert = [...wanted].filter(([key]) => !settled.has(key)).map(([, question]) => question);
  return plan;
}

/**
 * A stage run's unanswered questions (open or deferred), blocking first, then in the agent's
 * order. With `sinceRunId`, also those answered after that agent run started.
 * @param {import('pg').Pool | import('pg').PoolClient} db Pool or transaction.
 * @param {string} stageRunId Stage run.
 * @param {string} [sinceRunId] Agent run.
 * @returns {Promise<ExistingQuestion[]>} The questions.
 */
async function existingQuestions(db, stageRunId, sinceRunId) {
  const { rows } = await db.query(
    `SELECT q.id, q.text, q.blocking, q.status,
       EXISTS (SELECT 1 FROM audit_events e
               WHERE e.action IN ('question.added', 'question.deferred')
                 AND e.entity_type = 'open_question' AND e.entity_id = q.id::text
                 AND e.actor_type = 'agent') AS by_agent
     FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
     JOIN artifacts a ON a.id = v.artifact_id
     WHERE a.stage_run_id = $1 AND (q.status IN ('open', 'deferred') OR (q.status = 'answered'
       AND q.answered_at >= (SELECT started_at FROM agent_runs WHERE id = $2::uuid)))
     ORDER BY q.blocking DESC, q.position, q.created_at, q.id`,
    [stageRunId, sinceRunId ?? null],
  );
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    blocking: row.blocking,
    status: row.status,
    byAgent: row.by_agent,
  }));
}

/**
 * The unanswered questions of a stage run, as its agent is told about them.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<UnansweredQuestion[]>} Questions, most important first.
 */
export async function loadUnansweredQuestions(deps, stageRunId) {
  const rows = await existingQuestions(deps.pool, stageRunId);
  return rows.map(({ text, blocking, status }) => ({
    question: text,
    blocking,
    deferred: status === 'deferred',
  }));
}

/**
 * Save a draft's questions, inside the caller's workflow transaction. Every question added,
 * deferred or superseded gets its own audit event.
 * @param {import('pg').PoolClient} tx Transaction from `workflowTransaction`.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {Actor} actor The drafting agent.
 * @param {{ initiativeId: string, stageRunId: string, agentRunId: string, questions: ReadonlyArray<DraftQuestion>, replaces: boolean, versionFor: (question: DraftQuestion) => string }} draft
 *   Where the draft belongs, its questions, whether they replace the earlier ones, and the
 *   version each question is about.
 * @returns {Promise<void>}
 */
export async function saveDraftQuestions(tx, deps, actor, draft) {
  const { initiativeId, stageRunId, agentRunId } = draft;
  const existing = await existingQuestions(tx, stageRunId, agentRunId);
  const plan = planQuestions(existing, draft.questions, draft.replaces);
  /** @type {(id: string, change: string) => void} */
  const record = (id, change) =>
    audit(tx, deps, actor, `question.${change}`, { type: 'open_question', id }, initiativeId, {
      agentRunId,
    });
  for (const id of plan.supersede) {
    await tx.query(`UPDATE open_questions SET status = 'superseded' WHERE id = $1`, [id]);
    record(id, 'superseded');
  }
  for (const { id, position } of plan.defer) {
    await tx.query(`UPDATE open_questions SET status = 'deferred', position = $2 WHERE id = $1`, [
      id,
      position,
    ]);
    record(id, 'deferred');
  }
  for (const { id, position } of plan.keep) {
    await tx.query('UPDATE open_questions SET position = $2 WHERE id = $1', [id, position]);
  }
  for (const question of plan.insert) {
    await insertOpenQuestion(tx, deps, actor, {
      ...question,
      versionId: draft.versionFor(question),
      initiativeId,
    });
  }
}
