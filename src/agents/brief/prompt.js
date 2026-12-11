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
 * The user message for a Brief draft: the inputs, then, when re-drafting, the previous draft and
 * the reviewer feedback.
 * @param {StageContext} context Stage context.
 * @returns {Message[]} One user message.
 */
export function buildBriefMessages(context) {
  const parts = [
    'Draft the Brief from these inputs.',
    ...context.inputs.map((input) => documentElement('input', input.type, input.content)),
  ];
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
