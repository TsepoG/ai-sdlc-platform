// @ts-check

/**
 * The text two questions are compared by, to spot the same question asked again: case and
 * spacing are ignored.
 * @param {string} text Question.
 * @returns {string} Comparison key.
 */
export function questionKey(text) {
  return text.replaceAll(/\s+/g, ' ').trim().toLowerCase();
}
