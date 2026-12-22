// @ts-check
// Render a Brief as one Markdown document per Brief output. Pure.

/** @import { DraftArtifact } from '../../ai/index.js' */
/** @import { BriefOutput } from './schema.js' */

/**
 * One line of text: whitespace runs, including newlines, become one space, so a model's value
 * cannot start a heading or a list of its own.
 * @param {string} text Text.
 * @returns {string} Single-line text.
 */
function line(text) {
  return text.replaceAll(/\s+/g, ' ').trim();
}

/**
 * A bullet list, or a placeholder when there is nothing to list.
 * @param {ReadonlyArray<string>} items Items.
 * @returns {string} Markdown.
 */
function bullets(items) {
  const filled = items.map(line).filter((item) => item.length > 0);
  return filled.length === 0 ? '_None._' : filled.map((item) => `- ${item}`).join('\n');
}

/**
 * The marker shown after an item the agent inferred.
 * @param {'stated' | 'assumed'} source Where the item came from.
 * @returns {string} Marker, or nothing for stated items.
 */
function assumedMark(source) {
  return source === 'assumed' ? ' _(assumed)_' : '';
}

/**
 * Business rules as a list, each marked when assumed.
 * @param {ReadonlyArray<{ rule: string, source: 'stated' | 'assumed' }>} rules Rules.
 * @returns {string} Markdown.
 */
function businessRules(rules) {
  const items = rules
    .filter((rule) => line(rule.rule).length > 0)
    .map((rule) => `- ${line(rule.rule)}${assumedMark(rule.source)}`);
  return items.length === 0 ? '_None._' : items.join('\n');
}

/**
 * Join sections into a document ending in one newline.
 * @param {string[]} parts Sections.
 * @returns {string} Markdown.
 */
function doc(parts) {
  return `${parts.join('\n\n')}\n`;
}

/**
 * @param {BriefOutput} brief Brief.
 * @returns {string} Markdown.
 */
function featureHypothesis(brief) {
  const hypothesis = brief.featureHypothesis;
  return doc([
    '# Feature hypothesis',
    ...('statement' in hypothesis
      ? [`## Hypothesis\n\n${line(hypothesis.statement) || '_Not given._'}`]
      : []),
    `## Problem\n\n${line(hypothesis.problem) || '_Not given._'}`,
    `## Users\n\n${bullets(hypothesis.users)}`,
    `## Proposed solution\n\n${line(hypothesis.proposedSolution) || '_Not given._'}`,
    `## Success measures\n\n${bullets(hypothesis.successMeasures)}`,
    ...('businessRules' in brief
      ? [`## Business rules\n\n${businessRules(brief.businessRules)}`]
      : []),
    `## Assumptions\n\n${bullets(brief.assumptions)}`,
    ...('forRequirementsAnalysis' in brief
      ? [`## For requirements analysis\n\n${bullets(brief.forRequirementsAnalysis)}`]
      : []),
  ]);
}

/**
 * @param {BriefOutput} brief Brief.
 * @returns {string} Markdown.
 */
function userJourneys(brief) {
  const journeys = brief.userJourneys.map((journey) => {
    const steps = journey.steps.map(line).filter((step) => step.length > 0);
    const list =
      steps.length === 0 ? '_No steps._' : steps.map((step, i) => `${i + 1}. ${step}`).join('\n');
    return `## ${line(journey.title)}${assumedMark(journey.source)}\n\nActor: ${line(journey.actor)}\n\n${list}`;
  });
  return doc(['# User journeys', ...(journeys.length === 0 ? ['_None._'] : journeys)]);
}

/**
 * @param {BriefOutput} brief Brief.
 * @returns {string} Markdown.
 */
function nfrs(brief) {
  const items = brief.nfrs.map(
    (nfr) => `- **${nfr.category}:** ${line(nfr.requirement)}${assumedMark(nfr.source)}`,
  );
  return doc(['# Non-functional requirements', items.length === 0 ? '_None._' : items.join('\n')]);
}

/**
 * @param {BriefOutput} brief Brief.
 * @returns {string} Markdown.
 */
function epics(brief) {
  const items = brief.epics.map(
    (epic, i) =>
      `## ${i + 1}. ${line(epic.title)}${assumedMark(epic.source)}\n\n${line(epic.description)}\n\n**Why:** ${line(epic.why)}`,
  );
  return doc(['# Epics', ...(items.length === 0 ? ['_None._'] : items)]);
}

/** Output types, titles and renderers, in stage order. */
const OUTPUTS = /** @type {const} */ ([
  ['feature-hypothesis', 'Feature hypothesis', featureHypothesis],
  ['user-journeys', 'User journeys', userJourneys],
  ['nfrs', 'Non-functional requirements', nfrs],
  ['epics', 'Epics', epics],
]);

/**
 * Render a Brief as one Markdown artifact per Brief output.
 * @param {BriefOutput} brief Parsed Brief.
 * @returns {DraftArtifact[]} Artifacts, in stage order.
 */
export function renderBrief(brief) {
  return OUTPUTS.map(([type, title, render]) => ({
    type,
    title,
    content: render(brief),
    format: 'markdown',
  }));
}
