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
import { recordNotificationFailure } from './notify.js';
import { submitPackage } from './packages.js';
import { can, PERMISSION_ACTIONS } from '../workflow/index.js';
import { authorise } from './permissions.js';
import { getInitiative, getTimeline } from './queries.js';
import { diffVersions, getInbox, listInitiatives, listVersions } from './read-models.js';
import { addComment, addOpenQuestion, answerQuestion } from './questions.js';
import { getTimelinePage, listAgentRuns, verifyTimeline } from './timeline.js';
import { rateDraft, trialSummary } from './trial.js';
import { getVersion, saveVersion } from './versions.js';
export { ANSWERED_BY } from './agent-runs.js';

/** @typedef {import('./context.js').Actor} Actor */
/** @typedef {import('./context.js').Principal} Principal */
/** @typedef {import('./context.js').WorkflowDeps} WorkflowDeps */
/** @typedef {import('./context.js').DataPolicy} DataPolicy */
/** @typedef {import('./create.js').CreateInitiativeInput} CreateInitiativeInput */
/** @typedef {import('./versions.js').SaveVersionInput} SaveVersionInput */
/** @typedef {import('./versions.js').VersionView} VersionView */
/** @typedef {import('./decide.js').DecideInput} DecideInput */
/** @typedef {import('./decide.js').DecisionResult} DecisionResult */
/** @typedef {import('./packages.js').SubmittedPackage} SubmittedPackage */
/** @typedef {import('./queries.js').InitiativeView} InitiativeView */
/** @typedef {import('./queries.js').AgentStatusView} AgentStatusView */
/** @typedef {import('./read-models.js').InitiativePage} InitiativePage */
/** @typedef {import('./read-models.js').Inbox} Inbox */
/** @typedef {import('./read-models.js').VersionDiff} VersionDiff */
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
 * @property {(outcome: AgentRunOutcome & { artifacts: import('../ai/index.js').DraftArtifact[], questions: import('../ai/index.js').DraftQuestion[], replacesQuestions?: boolean }) => Promise<{ status: 'succeeded' | 'superseded', outputVersionIds: string[] }>} completeAgentRun
 *   Save the draft as agent-authored versions, or discard it if the stage moved on.
 * @property {(outcome: AgentRunOutcome & { errorCode: string }) => Promise<void>} failAgentRun
 *   Record a failed run with the usage it spent.
 * @property {(jobId: string) => Promise<boolean>} jobAlreadyDrafted
 *   Whether a job's run already finished.
 * @property {(target: { stageRunId: string, cycle: number }) => Promise<boolean>} pauseDraftingStep
 *   Pause a cycle's drafting step after its agent failed for good.
 */

/**
 * @typedef {object} WorkflowService Every operation takes the principal acting, and checks the
 *   permission matrix for them before it does anything.
 * @property {(input: CreateInitiativeInput, principal: Principal) => Promise<{ id: string, key: string }>} createInitiative
 *   Create an Initiative and start its first stage.
 * @property {(artifactId: string, input: SaveVersionInput, principal: Principal) => Promise<VersionView>} saveVersion
 *   Save content as a new immutable version.
 * @property {(versionId: string, principal: Principal) => Promise<VersionView & { content: string, createdByName: string | null }>} getVersion
 *   Read a version with its content.
 * @property {(stageRunId: string, versionIds: string[], principal: Principal) => Promise<SubmittedPackage>} submitPackage
 *   Submit versions for review.
 * @property {(gateRunId: string, input: DecideInput, principal: Principal) => Promise<DecisionResult>} decide
 *   Decide a gate: needs the gate's approver role, not a matrix entry.
 * @property {(versionId: string, input: { text: string, blocking: boolean }, principal: Principal) => Promise<{ id: string }>} addOpenQuestion
 *   Raise an open question on a version.
 * @property {(questionId: string, input: { answer: string }, principal: Principal) => Promise<{ id: string }>} answerQuestion
 *   Answer an open question.
 * @property {(versionId: string, input: { body: string, anchor?: Record<string, unknown> }, principal: Principal) => Promise<{ id: string }>} addComment
 *   Comment on a version.
 * @property {(initiativeId: string, principal: Principal) => Promise<InitiativeForReader>} getInitiative
 *   Read an Initiative with its stage runs, each saying which actions the matrix gives the
 *   principal there (for the web app; the service still checks every call).
 * @property {(initiativeId: string, principal: Principal) => Promise<import('../audit/index.js').StoredAuditEvent[]>} getTimeline
 *   The Initiative's audit trail.
 * @property {(initiativeId: string, query: import('./timeline.js').TimelinePageQuery, principal: Principal) => Promise<import('./timeline.js').TimelinePage>} getTimelinePage
 *   One page of the Initiative's audit trail, newest first, with actor names.
 * @property {(initiativeId: string, principal: Principal) => Promise<import('../audit/index.js').ChainVerification>} verifyTimeline
 *   Check the audit chain, counting the Initiative's events.
 * @property {(initiativeId: string, principal: Principal) => Promise<import('./timeline.js').AgentRunDetails[]>} listAgentRuns
 *   Every agent run of the Initiative, with provider, model, template version and cost.
 * @property {(agentRunId: string, input: { rating: import('./trial.js').DraftRatingValue, comment?: string }, principal: Principal) => Promise<import('./trial.js').DraftRating>} rateDraft
 *   Rate an agent's draft, or change the caller's earlier rating.
 * @property {(principal: Principal) => Promise<import('./trial.js').TrialSummary>} trialSummary
 *   Per Initiative an agent drafted for: its rating and what approving it took.
 * @property {(stageRunId: string, principal: Principal) => Promise<{ jobId: string }>} requestAgentRun
 *   Queue the stage agent to draft again (resuming a paused drafting step).
 * @property {(page: { limit: number, offset: number }, principal: Principal) => Promise<InitiativePage>} listInitiatives
 *   A page of Initiatives, most recently updated first.
 * @property {(principal: Principal) => Promise<Inbox>} getInbox
 *   What is waiting for the principal.
 * @property {(artifactId: string, principal: Principal) => Promise<import('./read-models.js').VersionHistory & { canEdit: boolean }>} listVersions
 *   An artifact's version history, and whether the principal may save a new version of it now.
 * @property {(principal: Principal) => Promise<Record<string, boolean>>} permissionsFor
 *   Which actions the principal's roles allow anywhere (conditional entries count as not
 *   allowed, since they depend on the target).
 * @property {(fromId: string, toId: string, principal: Principal) => Promise<VersionDiff>} diffVersions
 *   A line diff of two versions of the same artifact.
 */

/**
 * Create the workflow service: every operation checks the permission matrix, loads state, asks
 * the Phase 01 rules what happens, and writes the result with its audit events in one
 * transaction.
 * @param {{ pool: import('pg').Pool, stages: ReadonlyArray<import('../stages/index.js').StageDefinition>, contentStore: import('../content/index.js').ContentStore, separationOfDuties: import('../workflow/index.js').SeparationOfDutiesMode, permissions: import('../workflow/index.js').PermissionMatrix, dataPolicy?: import('./context.js').DataPolicy, publicBaseUrl?: string, now?: () => Date }} deps
 *   Pool, loaded stages, content store, separation-of-duties mode, permission matrix, data
 *   policy, the web app's origin (for links in notifications) and clock.
 * @returns {WorkflowService} The workflow service.
 */
export function createWorkflowService({
  pool,
  stages,
  contentStore,
  separationOfDuties,
  permissions,
  dataPolicy,
  publicBaseUrl,
  now = () => new Date(),
}) {
  return bindService({
    pool,
    stages,
    contentStore,
    separationOfDuties,
    permissions,
    dataPolicy,
    publicBaseUrl,
    now,
  });
}

/**
 * Create the recorder for notifications that failed for good: each becomes a
 * `notification.failed` audit event on its Initiative.
 * @param {{ pool: import('pg').Pool, stages: ReadonlyArray<import('../stages/index.js').StageDefinition>, contentStore: import('../content/index.js').ContentStore, now?: () => Date }} deps
 *   Pool, loaded stages, content store and clock.
 * @returns {(failure: import('../notifications/index.js').NotificationFailure) => Promise<void>}
 *   The recorder.
 */
export function createNotificationFailureRecorder({
  pool,
  stages,
  contentStore,
  now = () => new Date(),
}) {
  return (failure) => recordNotificationFailure({ pool, stages, contentStore, now }, failure);
}

/**
 * Create the database side of agent runs, on the same dependencies as the workflow service.
 * @param {{ pool: import('pg').Pool, stages: ReadonlyArray<import('../stages/index.js').StageDefinition>, contentStore: import('../content/index.js').ContentStore, publicBaseUrl?: string, now?: () => Date }} deps
 *   Pool, loaded stages, content store, the web app's origin (for links in notifications) and
 *   clock.
 * @returns {AgentRunStore} The store.
 */
export function createAgentRunStore({
  pool,
  stages,
  contentStore,
  publicBaseUrl,
  now = () => new Date(),
}) {
  /** @type {WorkflowDeps} */
  const deps = { pool, stages, contentStore, publicBaseUrl, now };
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
 * The actor of a principal, without their roles: operations record who acted, not what they held.
 * @param {Principal} principal Principal.
 * @returns {Actor} Their actor.
 */
function actorOf({ type, id }) {
  return { type, id };
}

/**
 * @typedef {import('./queries.js').StageRunView & { allowed: Record<string, boolean> }} StageRunForReader
 *   A stage run, with which actions the matrix gives the reader there.
 * @typedef {Omit<InitiativeView, 'stageRuns'> & { stageRuns: StageRunForReader[] }} InitiativeForReader
 *   An Initiative as one reader sees it.
 */

/**
 * Which actions the matrix gives a principal in a context.
 * @param {import('../workflow/index.js').PermissionMatrix} matrix Permission matrix.
 * @param {Principal} principal Principal.
 * @param {import('../workflow/index.js').PermissionContext} context Facts about the target.
 * @returns {Record<string, boolean>} Action → allowed.
 */
function allowedActions(matrix, principal, context) {
  return Object.fromEntries(
    PERMISSION_ACTIONS.map((action) => [action, can(matrix, action, principal.roles, context)]),
  );
}

/**
 * Bind every operation to its dependencies, behind its permission check.
 * @param {import('./decide.js').DecideDeps & { permissions: import('../workflow/index.js').PermissionMatrix }} deps
 *   Dependencies and the permission matrix.
 * @returns {WorkflowService} Bound operations.
 */
function bindService(deps) {
  /**
   * Check the matrix, then run the operation.
   * @template T
   * @param {Principal} principal Who is acting.
   * @param {import('../workflow/index.js').PermissionAction} action Action.
   * @param {import('./permissions.js').PermissionTarget | undefined} target What it is aimed at.
   * @param {() => Promise<T>} operation The operation.
   * @returns {Promise<T>} Its result.
   */
  const guarded = async (principal, action, target, operation) => {
    await authorise(deps, principal, action, target);
    return operation();
  };
  return {
    createInitiative: (input, principal) =>
      guarded(principal, 'initiative.create', undefined, () =>
        createInitiative(deps, input, actorOf(principal)),
      ),
    saveVersion: (artifactId, input, principal) =>
      guarded(principal, 'version.save', { artifact: artifactId }, () =>
        saveVersion(deps, artifactId, input, actorOf(principal)),
      ),
    getVersion: (versionId, principal) =>
      guarded(principal, 'read', undefined, () => getVersion(deps, versionId)),
    submitPackage: (stageRunId, versionIds, principal) =>
      guarded(principal, 'package.submit', { stageRun: stageRunId }, () =>
        submitPackage(deps, stageRunId, versionIds, actorOf(principal)),
      ),
    decide: (gateRunId, input, principal) =>
      decide(deps, gateRunId, input, actorOf(principal), principal.roles),
    addOpenQuestion: (versionId, input, principal) =>
      guarded(principal, 'question.raise', { version: versionId }, () =>
        addOpenQuestion(deps, versionId, input, actorOf(principal)),
      ),
    answerQuestion: (questionId, input, principal) =>
      guarded(principal, 'question.answer', { question: questionId }, () =>
        answerQuestion(deps, questionId, input, actorOf(principal)),
      ),
    addComment: (versionId, input, principal) =>
      guarded(principal, 'comment.add', { version: versionId }, () =>
        addComment(deps, versionId, input, actorOf(principal)),
      ),
    getInitiative: (initiativeId, principal) =>
      guarded(principal, 'read', undefined, async () => {
        const view = await getInitiative(deps, initiativeId);
        const creator = view.requesterId === principal.id;
        return {
          ...view,
          stageRuns: view.stageRuns.map((run) => ({
            ...run,
            allowed: allowedActions(deps.permissions, principal, {
              creator,
              stage: run.stageKey,
            }),
          })),
        };
      }),
    getTimeline: (initiativeId, principal) =>
      guarded(principal, 'read', undefined, () => getTimeline(deps, initiativeId)),
    getTimelinePage: (initiativeId, query, principal) =>
      guarded(principal, 'read', undefined, () => getTimelinePage(deps, initiativeId, query)),
    verifyTimeline: (initiativeId, principal) =>
      guarded(principal, 'read', undefined, () => verifyTimeline(deps, initiativeId)),
    listAgentRuns: (initiativeId, principal) =>
      guarded(principal, 'read', undefined, () => listAgentRuns(deps, initiativeId, principal.id)),
    rateDraft: (agentRunId, input, principal) =>
      guarded(principal, 'draft.rate', undefined, () =>
        rateDraft(deps, actorOf(principal), agentRunId, input),
      ),
    trialSummary: (principal) =>
      guarded(principal, 'trial.read', undefined, () => trialSummary(deps)),
    listInitiatives: (page, principal) =>
      guarded(principal, 'read', undefined, () => listInitiatives(deps, page)),
    getInbox: (principal) => guarded(principal, 'read', undefined, () => getInbox(deps, principal)),
    listVersions: (artifactId, principal) =>
      guarded(principal, 'read', undefined, async () => {
        const history = await listVersions(deps, artifactId);
        const context = { creator: history.requesterId === principal.id, stage: history.stageKey };
        return {
          ...history,
          canEdit:
            (history.stageRunState === 'active' || history.reopensReview) &&
            can(deps.permissions, 'version.save', principal.roles, context),
        };
      }),
    permissionsFor: async (principal) => allowedActions(deps.permissions, principal, {}),
    diffVersions: (fromId, toId, principal) =>
      guarded(principal, 'read', undefined, () => diffVersions(deps, fromId, toId)),
    requestAgentRun: (stageRunId, principal) =>
      guarded(principal, 'agent.rerun', { stageRun: stageRunId }, () =>
        requestAgentRun(deps, stageRunId, actorOf(principal)),
      ),
  };
}
