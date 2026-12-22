// @ts-check
// Build the Brief agent's message. Everything people wrote goes in as delimited, escaped data:
// a document cannot close its own element or open a new one, so it cannot pose as instructions.

/** @import { Message, StageContext } from '../../ai/index.js' */

/**
 * Escape text for use inside an element or attribute.
 * @param {string} text Untrusted text.
 * @returns {string} Text with `&`, `<`, `>` and `"` escaped.
 */
export function escapeData(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * One delimited document.
 * @param {string} role What the document is (`input` or `previous-draft`).
 * @param {string} type Artifact type.
 * @param {string} content Its content.
 * @returns {string} The element.
 */
function documentElement(role, type, content) {
  return `<document role="${role}" type="${escapeData(type)}">\n${escapeData(content)}\n</document>`;
}

/**
 * One answered question, escaped like every other piece of data.
 * @param {import('../../ai/index.js').AnsweredQuestion} answered Question and answer.
 * @returns {string} The element.
 */
function answeredQuestionElement({ question, answer, answeredBy }) {
  return (
    `<answered-question answered-by="${escapeData(answeredBy)}">\n` +
    `<question>${escapeData(question)}</question>\n<answer>${escapeData(answer)}</answer>\n` +
    '</answered-question>'
  );
}

/**
 * One question nobody has answered yet, escaped, with the list it was on.
 * @param {import('../../ai/index.js').UnansweredQuestion} unanswered Question.
 * @returns {string} The element.
 */
function unansweredQuestionElement({ question, blocking, deferred }) {
  const list = deferred ? 'for-requirements-analysis' : 'open-questions';
  return `<unanswered-question list="${list}" blocking="${blocking}">${escapeData(question)}</unanswered-question>`;
}

/**
 * The organisation context as one element: where it works and which regulations apply.
 * @param {import('./context.js').OrganisationContext} organisation Context.
 * @returns {string} The element.
 */
function organisationElement(organisation) {
  const regulations = organisation.regulations
    .map((regulation) => `<regulation>${escapeData(regulation)}</regulation>`)
    .join('\n');
  return `<organisation region="${escapeData(organisation.region)}">\n${regulations}\n</organisation>`;
}

/**
 * The user message for a Brief draft: the organisation context when there is one, the inputs,
 * the questions people have answered and those still unanswered, then, when re-drafting, the previous draft and the
 * reviewer feedback.
 * @param {StageContext} context Stage context.
 * @param {import('./context.js').OrganisationContext} [organisation] Organisation context.
 * @returns {Message[]} One user message.
 */
export function buildBriefMessages(context, organisation) {
  const parts = [
    ...(organisation === undefined ? [] : [organisationElement(organisation)]),
    'Draft the Brief from these inputs.',
    ...context.inputs.map((input) => documentElement('input', input.type, input.content)),
  ];
  if (context.answeredQuestions.length > 0) {
    parts.push(
      'These open questions have been answered. Treat each answer as a decision from the ' +
        'business and use it in the draft. Do not ask the same question again unless its answer ' +
        'is unclear.',
      ...context.answeredQuestions.map(answeredQuestionElement),
    );
  }
  if (context.unansweredQuestions.length > 0) {
    parts.push(
      'These questions from earlier drafts have not been answered. Keep each one that still ' +
        'applies, in exactly the same words. Drop one only if an answer has settled it.',
      ...context.unansweredQuestions.map(unansweredQuestionElement),
    );
  }
  if (context.previousDraft.length > 0 || context.priorFeedback.length > 0) {
    parts.push(
      'This is a re-draft. Revise the previous draft to address the reviewer feedback.',
      ...context.previousDraft.map((draft) =>
        documentElement('previous-draft', draft.type, draft.content),
      ),
      ...context.priorFeedback.map(
        (feedback) => `<feedback>\n${escapeData(feedback)}\n</feedback>`,
      ),
    );
  }
  return [{ role: 'user', content: parts.join('\n\n') }];
}
