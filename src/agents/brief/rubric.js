// @ts-check
// Deterministic self-check of a Brief. Pure. Details name sections and counts, never content.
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
  'assumptions-listed': (brief) => {
    const assumed = [...brief.userJourneys, ...brief.nfrs, ...brief.epics].filter(
      (item) => item.source === 'assumed',
    ).length;
    const listed = brief.assumptions.filter(filled).length;
    return assumed > 0 && listed === 0
      ? { passed: false, detail: `${assumed} items marked assumed, no assumptions listed` }
      : { passed: true };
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
