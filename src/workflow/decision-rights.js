// @ts-check
import { NotAuthorisedError, SeparationOfDutiesError } from '../errors/index.js';

/**
 * How strictly separation of duties applies to gate decisions (ADR 0006):
 * - `off`: anyone with the gate's role may decide, even someone who edited or submitted the package;
 * - `editors`: people who created or edited a version in the package may not decide;
 * - `editors-and-submitters`: neither may the person who submitted it.
 */
export const SEPARATION_OF_DUTIES_MODES = /** @type {const} */ ([
  'off',
  'editors',
  'editors-and-submitters',
]);

/** @typedef {typeof SEPARATION_OF_DUTIES_MODES[number]} SeparationOfDutiesMode */

/**
 * @typedef {object} PackageInvolvement
 * @property {ReadonlyArray<string>} editorIds Who created or edited a version in the package.
 * @property {string} submitterId Who submitted the package.
 */

/**
 * The people separation of duties bars from deciding a package's gate, under a mode.
 * @param {SeparationOfDutiesMode} mode Separation-of-duties mode.
 * @param {PackageInvolvement} involvement Editors and submitter of the package.
 * @returns {string[]} IDs barred from deciding; none when the rule is off.
 */
export function barredDeciders(mode, { editorIds, submitterId }) {
  if (mode === 'off') {
    return [];
  }
  if (mode === 'editors') {
    return [...editorIds];
  }
  return [...new Set([...editorIds, submitterId])];
}

/**
 * @typedef {object} DecisionRightsInput
 * @property {string} reviewerId Person deciding.
 * @property {ReadonlyArray<string>} reviewerRoles Roles the reviewer holds.
 * @property {string} approverRole Role the gate requires.
 * @property {ReadonlyArray<string>} packageAuthorIds People barred from deciding by separation of
 *   duties (see `barredDeciders`); empty when the rule is off.
 */

/**
 * @typedef {{ allowed: true } | { allowed: false, reason: 'missing_role' | 'author_of_package' }} DecisionRights
 */

/**
 * Decide whether a reviewer may decide a gate: they always need the gate's role, and must not be
 * among the people separation of duties bars (`packageAuthorIds`).
 * @param {DecisionRightsInput} input Reviewer, gate role and package authors.
 * @returns {DecisionRights} Allowed, or the reason it is not.
 */
export function checkDecisionRights({ reviewerId, reviewerRoles, approverRole, packageAuthorIds }) {
  if (!reviewerRoles.includes(approverRole)) {
    return { allowed: false, reason: 'missing_role' };
  }
  if (packageAuthorIds.includes(reviewerId)) {
    return { allowed: false, reason: 'author_of_package' };
  }
  return { allowed: true };
}

/**
 * Throw unless the reviewer may decide the gate.
 * @param {DecisionRightsInput} input Reviewer, gate role and package authors.
 * @returns {void}
 * @throws {NotAuthorisedError} When the reviewer lacks the gate's role (HTTP 403).
 * @throws {SeparationOfDutiesError} When the reviewer authored or edited the package (HTTP 403).
 */
export function assertCanDecide(input) {
  const rights = checkDecisionRights(input);
  if (rights.allowed) {
    return;
  }
  if (rights.reason === 'missing_role') {
    throw new NotAuthorisedError(`Deciding this gate needs the "${input.approverRole}" role`);
  }
  throw new SeparationOfDutiesError(
    'You authored or edited a version in this package, so you cannot decide its gate',
  );
}
