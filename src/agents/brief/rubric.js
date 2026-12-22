// @ts-check
// Deterministic self-check of a Brief. Pure. Details name sections and counts, never content.
import { questionKey } from '../../ai/index.js';
import { MAX_NON_BLOCKING_QUESTIONS } from './questions.js';
import { NFR_CATEGORIES } from './schema.js';

/** @import { RubricCheck } from '../../ai/index.js' */
/** @import { BriefOutput } from './schema.js' */

/**
 * @typedef {object} RubricItem
 * @property {string} id Check ID, one of `BRIEF_CHECK_IDS`.
 * @property {string} description What it checks, as a reviewer reads it.
 */

/** @typedef {{ passed: boolean, detail?: string }} CheckResult */

/**
 * Whether a string has content.
 * @param {string} text Text.
 * @returns {boolean} True when it is not blank.
 */
const filled = (text) => text.trim().length > 0;

/**
 * Sections of the Brief that are missing or empty.
 * @param {BriefOutput} brief Brief.
 * @returns {string[]} Their names.
 */
function emptySections(brief) {
  const { featureHypothesis: hypothesis } = brief;
  /** @type {Array<[string, boolean]>} */
  const sections = [
    ['problem', filled(hypothesis.problem)],
    ['users', hypothesis.users.some(filled)],
    ['proposed solution', filled(hypothesis.proposedSolution)],
    ['user journeys', brief.userJourneys.some((journey) => filled(journey.title))],
    ['NFRs', brief.nfrs.some((nfr) => filled(nfr.requirement))],
    ['epics', brief.epics.some((epic) => filled(epic.title))],
  ];
  return sections.filter(([, ok]) => !ok).map(([name]) => name);
}

const MAX_EPICS = 12;
/** "We believe … for … will … measured by …", in that order, case ignored. */
const HYPOTHESIS_PARTS = ['we believe', ' for ', ' will ', 'measured by'];

/**
 * Whether a hypothesis statement has the testable shape.
 * @param {string} statement Statement.
 * @returns {boolean} True when every part appears, in order.
 */
function testable(statement) {
  const text = statement.toLowerCase();
  let from = 0;
  for (const part of HYPOTHESIS_PARTS) {
    const at = text.indexOf(part, from);
    if (at === -1) {
      return false;
    }
    from = at + part.length;
  }
  return true;
}
const categories = new Set(NFR_CATEGORIES);

/** @type {Readonly<Record<string, (brief: BriefOutput) => CheckResult>>} */
const CHECKS = Object.freeze({
  'sections-present': (brief) => {
    const empty = emptySections(brief);
    return empty.length === 0
      ? { passed: true }
      : { passed: false, detail: `empty: ${empty.join(', ')}` };
  },
  'success-measure': (brief) => ({
    passed: brief.featureHypothesis.successMeasures.some(filled),
  }),
  'epic-count': (brief) => {
    const count = brief.epics.length;
    return { passed: count >= 1 && count <= MAX_EPICS, detail: `${count} epics` };
  },
  'nfr-category': (brief) => {
    const incomplete = brief.nfrs.filter(
      (nfr) => !categories.has(nfr.category) || !filled(nfr.requirement),
    ).length;
    return incomplete === 0
      ? { passed: true }
      : { passed: false, detail: `${incomplete} NFRs without a category or requirement` };
  },
  'hypothesis-testable': (brief) => {
    const statement =
      'statement' in brief.featureHypothesis ? brief.featureHypothesis.statement : '';
    return testable(statement)
      ? { passed: true }
      : { passed: false, detail: 'no "We believe … for … will … measured by …" statement' };
  },
  'assumptions-listed': (brief) => {
    const rules = 'businessRules' in brief ? brief.businessRules : [];
    const assumed = [...brief.userJourneys, ...rules, ...brief.nfrs, ...brief.epics].filter(
      (item) => item.source === 'assumed',
    ).length;
    const listed = brief.assumptions.filter(filled).length;
    return assumed > 0 && listed === 0
      ? { passed: false, detail: `${assumed} items marked assumed, no assumptions listed` }
      : { passed: true };
  },
  'non-blocking-cap': (brief) => {
    const count = brief.openQuestions.filter((question) => !question.blocking).length;
    return !('forRequirementsAnalysis' in brief) || count <= MAX_NON_BLOCKING_QUESTIONS
      ? { passed: true }
      : { passed: false, detail: `${count} non-blocking questions` };
  },
  'questions-separate': (brief) => {
    const later = 'forRequirementsAnalysis' in brief ? brief.forRequirementsAnalysis : [];
    const open = new Set(brief.openQuestions.map((question) => questionKey(question.text)));
    const both = later.filter((text) => open.has(questionKey(text))).length;
    return both === 0 ? { passed: true } : { passed: false, detail: `${both} in both lists` };
  },
  'readiness-matches': (brief) => {
    if (!('readiness' in brief)) {
      return { passed: true };
    }
    // The count may be higher: blocking questions of earlier drafts still count.
    const listed = brief.openQuestions.filter((question) => question.blocking).length;
    const { ready, blockingCount } = brief.readiness;
    return ready === (blockingCount === 0) && blockingCount >= listed
      ? { passed: true }
      : { passed: false, detail: `ready: ${ready}, blocking: ${blockingCount}, listed: ${listed}` };
  },
});

/** IDs of the checks a rubric may name. */
export const BRIEF_CHECK_IDS = Object.freeze(Object.keys(CHECKS));

/**
 * Run the rubric's checks against a Brief.
 * @param {BriefOutput} brief Parsed Brief.
 * @param {ReadonlyArray<RubricItem>} rubric Checks to run, from the template.
 * @returns {RubricCheck[]} One result per rubric item.
 */
export function checkBrief(brief, rubric) {
  return rubric.map((item) => {
    const result = CHECKS[item.id](brief);
    return { id: item.id, description: item.description, ...result };
  });
}
