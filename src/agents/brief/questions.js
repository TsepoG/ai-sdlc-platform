// @ts-check
// The question rules of Brief template v3, applied to what the model returned, so the Brief
// converges whatever the model does: every blocking question is listed, at most five others are,
// and the rest go to requirements analysis. Pure.
import { questionKey } from '../../ai/index.js';

/** @import { UnansweredQuestion } from '../../ai/index.js' */
/** @import { BriefOutput, BriefOutputV3 } from './schema.js' */

/** Most non-blocking questions a Brief asks. Blocking questions are never capped. */
export const MAX_NON_BLOCKING_QUESTIONS = 5;

/**
 * Apply the question rules to a Brief. Earlier templates have no such rules: their Briefs are
 * returned as they are.
 * @param {BriefOutput} brief Brief as the model returned it.
 * @param {ReadonlyArray<UnansweredQuestion>} unanswered Questions from earlier drafts nobody has
 *   answered. A blocking one still blocks, whatever this draft says.
 * @returns {BriefOutput} The Brief with its questions sorted out and its readiness worked out.
 */
export function applyQuestionRules(brief, unanswered) {
  if (!('forRequirementsAnalysis' in brief)) {
    return brief;
  }
  const stillBlocking = new Set(
    unanswered.filter((each) => each.blocking).map((each) => questionKey(each.question)),
  );
  const asked = brief.openQuestions.map(({ text, blocking }) => ({
    text: text.trim(),
    blocking: blocking || stillBlocking.has(questionKey(text)),
  }));
  // Blocking first, so a question asked twice counts once, in its stronger form.
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {(text: string) => boolean} */
  const isNew = (text) => {
    const key = questionKey(text);
    const fresh = key.length > 0 && !seen.has(key);
    seen.add(key);
    return fresh;
  };
  const blocking = asked.filter((each) => each.blocking && isNew(each.text));
  const others = asked.filter((each) => !each.blocking && isNew(each.text));
  const detail = brief.forRequirementsAnalysis
    .map((text) => text.trim())
    .filter((text) => !stillBlocking.has(questionKey(text)) && isNew(text));
  const blockingKeys = new Set([
    ...stillBlocking,
    ...blocking.map((each) => questionKey(each.text)),
  ]);
  /** @type {BriefOutputV3} */
  const converged = {
    ...brief,
    openQuestions: [...blocking, ...others.slice(0, MAX_NON_BLOCKING_QUESTIONS)],
    forRequirementsAnalysis: [
      ...others.slice(MAX_NON_BLOCKING_QUESTIONS).map((each) => each.text),
      ...detail,
    ],
    readiness: {
      ready: blockingKeys.size === 0,
      blockingCount: blockingKeys.size,
      summary: brief.readiness.summary.trim(),
    },
  };
  return converged;
}
