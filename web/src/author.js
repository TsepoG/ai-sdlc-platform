// @ts-check

/**
 * Who wrote a version, for people: agents are marked as such, people by name when known.
 * @param {import('./types.js').VersionSummary} version Version.
 * @returns {string} The author line.
 */
export function authorOf(version) {
  if (version.createdByType === 'agent') {
    return 'drafted by agent';
  }
  return `by ${version.createdByName ?? version.createdById}`;
}
