// @ts-check
// Reopening review of an approved stage when one of its artifacts gets a new version (core-design
// section 5: "New version of an approved upstream artifact"). Pure: stage order comes from the
// configuration, and no stage key is special.
import { InvalidTransitionError } from '../errors/index.js';

/** @import { StageDefinition } from '../stages/index.js' */

/**
 * @typedef {object} StageRunState
 * @property {string} id Stage run ID.
 * @property {string} stageKey Stage key.
 * @property {number} attempt Attempt number within its stage.
 * @property {string} state Stage run state.
 */

/**
 * @typedef {object} ReopenPlan
 * @property {string} stageKey Stage that reopens; the Initiative moves back to it.
 * @property {string[]} upstreamChanged Later stage runs, active or approved, that used what is
 *   changing: they become `upstream_changed` and wait until the reopened stage is approved again.
 */

/** States of a later run that still depends on the reopened stage's approval. */
const DEPENDENT_STATES = Object.freeze(['active', 'approved']);

/**
 * The order of a stage in the workflow.
 * @param {ReadonlyArray<StageDefinition>} stages Stage configuration.
 * @param {string} key Stage key.
 * @returns {number} Its order.
 * @throws {InvalidTransitionError} When the configuration has no such stage.
 */
function orderOf(stages, key) {
  const stage = stages.find((candidate) => candidate.key === key);
  if (stage === undefined) {
    throw new InvalidTransitionError(`The stage configuration has no stage "${key}"`);
  }
  return stage.order;
}

/**
 * Decide what reopening an approved stage run means. Only the latest attempt of a stage can be
 * reopened, and only while it is approved.
 * @param {ReadonlyArray<StageDefinition>} stages Stage configuration.
 * @param {ReadonlyArray<StageRunState>} runs Every stage run of the Initiative.
 * @param {string} stageRunId The approved run whose artifact is being edited.
 * @returns {ReopenPlan} The stage to reopen and the later runs to flag.
 * @throws {InvalidTransitionError} When the run is unknown, not approved, or not the latest
 *   attempt of its stage.
 */
export function reopenPlan(stages, runs, stageRunId) {
  const run = runs.find((candidate) => candidate.id === stageRunId);
  if (run === undefined) {
    throw new InvalidTransitionError('The stage run is not part of this Initiative');
  }
  if (run.state !== 'approved') {
    throw new InvalidTransitionError(`Only an approved stage run can reopen (it is ${run.state})`);
  }
  const newer = runs.some(
    (other) => other.stageKey === run.stageKey && other.attempt > run.attempt,
  );
  if (newer) {
    throw new InvalidTransitionError('Only the latest attempt of a stage can reopen');
  }
  const order = orderOf(stages, run.stageKey);
  return {
    stageKey: run.stageKey,
    upstreamChanged: runs
      .filter(
        (other) =>
          orderOf(stages, other.stageKey) > order && DEPENDENT_STATES.includes(other.state),
      )
      .map((other) => other.id),
  };
}

/**
 * The way out of `upstream_changed` (owner's decision, Phase 05): when a stage is approved
 * again, every later run waiting on it is superseded, and the next stage starts a fresh attempt
 * from the new approval, as after a rework (ADR 0004).
 * @param {ReadonlyArray<StageDefinition>} stages Stage configuration.
 * @param {ReadonlyArray<StageRunState>} runs Every stage run of the Initiative.
 * @param {string} approvedStageKey Stage just approved.
 * @returns {string[]} Later runs to supersede.
 * @throws {InvalidTransitionError} When a run names a stage the configuration lacks.
 */
export function supersededOnApproval(stages, runs, approvedStageKey) {
  const order = orderOf(stages, approvedStageKey);
  return runs
    .filter((run) => run.state === 'upstream_changed' && orderOf(stages, run.stageKey) > order)
    .map((run) => run.id);
}
