// @ts-check
import {
  completeAgentRun,
  failAgentRun,
  findDraftingStep,
  jobAlreadyDrafted,
  loadAgentInputs,
  pauseDraftingStep,
  requestAgentRun,
  startAgentRun,
} from './agent-runs.js';
import { createInitiative } from './create.js';
import { decide } from './decide.js';
import { submitPackage } from './packages.js';
import { getInitiative, getTimeline } from './queries.js';
import { addComment, addOpenQuestion, answerQuestion } from './questions.js';
import { getVersion, saveVersion } from './versions.js';

/** @typedef {import('./context.js').Actor} Actor */
/** @typedef {import('./context.js').WorkflowDeps} WorkflowDeps */
/** @typedef {import('./create.js').CreateInitiativeInput} CreateInitiativeInput */
/** @typedef {import('./versions.js').SaveVersionInput} SaveVersionInput */
/** @typedef {import('./versions.js').VersionView} VersionView */
/** @typedef {import('./decide.js').DecideInput} DecideInput */
/** @typedef {import('./decide.js').DecisionResult} DecisionResult */
/** @typedef {import('./packages.js').SubmittedPackage} SubmittedPackage */
/** @typedef {import('./queries.js').InitiativeView} InitiativeView */
/** @typedef {import('./agent-runs.js').DraftingStep} DraftingStep */
/** @typedef {import('./agent-runs.js').AgentRunStart} AgentRunStart */
/** @typedef {import('./agent-runs.js').AgentRunOutcome} AgentRunOutcome */
/** @typedef {import('./agent-runs.js').AgentInputs} AgentInputs */
/** @typedef {import('./agent-runs.js').ToolRefusalRecord} ToolRefusalRecord */

/**
 * @typedef {object} AgentRunStore
 * @property {(stageRunId: string) => Promise<DraftingStep>} findDraftingStep
 *   The running agent-drafted step of a stage run's current cycle.
 * @property {(start: AgentRunStart) => Promise<{ agentRunId: string }>} startAgentRun
 *   Record a run as running, if its step is still drafting.
 * @property {(step: DraftingStep) => Promise<AgentInputs>} loadAgentInputs
 *   What the agent drafts from.
 * @property {(outcome: AgentRunOutcome & { artifacts: import('../ai/index.js').DraftArtifact[], questions: import('../ai/index.js').DraftQuestion[] }) => Promise<{ status: 'succeeded' | 'superseded', outputVersionIds: string[] }>} completeAgentRun
 *   Save the draft as agent-authored versions, or discard it if the stage moved on.
 * @property {(outcome: AgentRunOutcome & { errorCode: string }) => Promise<void>} failAgentRun
 *   Record a failed run with the usage it spent.
 * @property {(jobId: string) => Promise<boolean>} jobAlreadyDrafted
 *   Whether a job's run already finished.
 * @property {(target: { stageRunId: string, cycle: number }) => Promise<boolean>} pauseDraftingStep
 *   Pause a cycle's drafting step after its agent failed for good.
 */

/**
 * @typedef {object} WorkflowService
 * @property {(input: CreateInitiativeInput, actor: Actor) => Promise<{ id: string, key: string }>} createInitiative
 *   Create an Initiative and start its first stage.
 * @property {(artifactId: string, input: SaveVersionInput, actor: Actor) => Promise<VersionView>} saveVersion
 *   Save content as a new immutable version.
 * @property {(versionId: string) => Promise<VersionView & { content: string }>} getVersion
 *   Read a version with its content.
 * @property {(stageRunId: string, versionIds: string[], actor: Actor) => Promise<SubmittedPackage>} submitPackage
 *   Submit versions for review.
 * @property {(gateRunId: string, input: DecideInput, actor: Actor, roles: ReadonlyArray<string>) => Promise<DecisionResult>} decide
 *   Decide a gate.
 * @property {(versionId: string, input: { text: string, blocking: boolean }, actor: Actor) => Promise<{ id: string }>} addOpenQuestion
 *   Raise an open question on a version.
 * @property {(questionId: string, input: { answer: string }, actor: Actor) => Promise<{ id: string }>} answerQuestion
 *   Answer an open question.
 * @property {(versionId: string, input: { body: string, anchor?: Record<string, unknown> }, actor: Actor) => Promise<{ id: string }>} addComment
 *   Comment on a version.
 * @property {(initiativeId: string) => Promise<InitiativeView>} getInitiative
 *   Read an Initiative with its stage runs.
 * @property {(initiativeId: string) => Promise<import('../audit/index.js').StoredAuditEvent[]>} getTimeline
 *   The Initiative's audit trail.
 * @property {(stageRunId: string, actor: Actor) => Promise<{ jobId: string }>} requestAgentRun
 *   Queue the stage agent to draft again (resuming a paused drafting step).
 */

/**
 * Create the workflow service: every operation loads state, asks the Phase 01 rules what
 * happens, and writes the result with its audit events in one transaction.
 * @param {{ pool: import('pg').Pool, stages: ReadonlyArray<import('../stages/index.js').StageDefinition>, contentStore: import('../content/index.js').ContentStore, separationOfDuties: import('../workflow/index.js').SeparationOfDutiesMode, now?: () => Date }} deps
 *   Pool, loaded stages, content store, separation-of-duties mode and clock.
 * @returns {WorkflowService} The workflow service.
 */
export function createWorkflowService({
  pool,
  stages,
  contentStore,
  separationOfDuties,
  now = () => new Date(),
}) {
  return bindService({ pool, stages, contentStore, separationOfDuties, now });
}

/**
 * Create the database side of agent runs, on the same dependencies as the workflow service.
 * @param {{ pool: import('pg').Pool, stages: ReadonlyArray<import('../stages/index.js').StageDefinition>, contentStore: import('../content/index.js').ContentStore, now?: () => Date }} deps
 *   Pool, loaded stages, content store and clock.
 * @returns {AgentRunStore} The store.
 */
export function createAgentRunStore({ pool, stages, contentStore, now = () => new Date() }) {
  /** @type {WorkflowDeps} */
  const deps = { pool, stages, contentStore, now };
  return {
    findDraftingStep: (stageRunId) => findDraftingStep(deps, stageRunId),
    startAgentRun: (start) => startAgentRun(deps, start),
    loadAgentInputs: (step) => loadAgentInputs(deps, step),
    completeAgentRun: (outcome) => completeAgentRun(deps, outcome),
    failAgentRun: (outcome) => failAgentRun(deps, outcome),
    jobAlreadyDrafted: (jobId) => jobAlreadyDrafted(deps, jobId),
    pauseDraftingStep: (target) => pauseDraftingStep(deps, target),
  };
}

/**
 * Bind every operation to its dependencies.
 * @param {import('./decide.js').DecideDeps} deps Dependencies.
 * @returns {WorkflowService} Bound operations.
 */
function bindService(deps) {
  return {
    createInitiative: (input, actor) => createInitiative(deps, input, actor),
    saveVersion: (artifactId, input, actor) => saveVersion(deps, artifactId, input, actor),
    getVersion: (versionId) => getVersion(deps, versionId),
    submitPackage: (stageRunId, versionIds, actor) =>
      submitPackage(deps, stageRunId, versionIds, actor),
    decide: (gateRunId, input, actor, roles) => decide(deps, gateRunId, input, actor, roles),
    addOpenQuestion: (versionId, input, actor) => addOpenQuestion(deps, versionId, input, actor),
    answerQuestion: (questionId, input, actor) => answerQuestion(deps, questionId, input, actor),
    addComment: (versionId, input, actor) => addComment(deps, versionId, input, actor),
    getInitiative: (initiativeId) => getInitiative(deps, initiativeId),
    getTimeline: (initiativeId) => getTimeline(deps, initiativeId),
    requestAgentRun: (stageRunId, actor) => requestAgentRun(deps, stageRunId, actor),
  };
}
