// @ts-check
// Run a stage agent once: claim the drafting step, check the data guard, draft through the
// stage's model under the tool allow-list, self-check, and save the draft as agent-authored
// versions. Agents draft; they never submit, approve or write anywhere else.
import { AgentRunError, ProviderError } from '../errors/index.js';
import { assertModelAllowed } from './data-guard.js';
import { createModelCaller } from './tool-loop.js';

/** @import { DraftArtifact, DraftQuestion, DraftResult, ProviderRegistry, RubricCheck, StageAgent, StageContext, Usage } from '../ai/index.js' */
/** @import { StageDefinition } from '../stages/index.js' */
/** @import { AgentRunStore, DraftingStep, ToolRefusalRecord } from '../initiatives/index.js' */
/** @import { ToolRegistry } from './tools.js' */

/** Most rounds of tool calls in one model call. */
export const MAX_TOOL_TURNS = 8;
/** Formats a drafted artifact may have. */
const FORMATS = new Set(['markdown', 'text', 'json']);
/** Starts a question made from a failed rubric check, which the agent is not asked to repeat. */
const RUBRIC_PREFIX = 'Rubric: ';

/**
 * @typedef {object} AgentRuntimeDeps
 * @property {AgentRunStore} store Database side of agent runs.
 * @property {ReadonlyArray<StageDefinition>} stages Loaded stages.
 * @property {ReadonlyMap<string, StageAgent>} agents Stage agents by key.
 * @property {ProviderRegistry} providers Model providers, routed per stage.
 * @property {ToolRegistry} tools Tools the platform offers agents.
 * @property {boolean} allowExternal Whether data may be sent to an external model.
 * @property {number} [maxToolTurns] Most rounds of tool calls in one model call.
 * @property {() => number} [clock] Monotonic milliseconds, for the run's duration.
 * @property {RuntimeLogger} [logger] Where a failure to record a failed run is reported.
 */

/**
 * @typedef {object} RuntimeLogger
 * @property {(details: Record<string, unknown>, message: string) => void} error Log an error.
 */

/**
 * @typedef {object} AgentRunResult
 * @property {string} agentRunId The run.
 * @property {'succeeded' | 'superseded'} status Saved, or discarded because the stage moved on.
 * @property {string[]} outputVersionIds Versions it saved.
 */

/**
 * Run the stage agent for a stage run's current drafting step.
 * @param {AgentRuntimeDeps} deps Dependencies.
 * @param {string} stageRunId Stage run to draft for.
 * @param {{ jobId?: string }} [options] The job running it, recorded on the run.
 * @returns {Promise<AgentRunResult>} The run.
 * @throws {AgentRunError | ProviderError} When the run fails; it is recorded as failed first.
 */
export async function runStageAgent(deps, stageRunId, { jobId } = {}) {
  const { store, clock = () => performance.now() } = deps;
  const step = await store.findDraftingStep(stageRunId);
  const stage = stageFor(deps.stages, step.stageKey);
  const agent = agentFor(deps.agents, stage);
  const { provider, model } = deps.providers.resolve(stage.key);
  const { agentRunId } = await store.startAgentRun({
    step,
    agentKey: agent.key,
    agentVersion: agent.version,
    templateVersion: agent.templateVersion,
    provider: provider.id,
    model,
    ...(jobId === undefined ? {} : { jobId }),
  });
  const started = clock();
  /** @type {ToolRefusalRecord[]} */
  const toolRefusals = [];
  /** @type {string[]} */
  let inputVersionIds = [];
  /** @type {() => Usage} */
  let usage = () => ({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
  const outcome = () => ({
    agentRunId,
    step,
    agentKey: agent.key,
    inputVersionIds,
    usage: usage(),
    durationMs: clock() - started,
    toolRefusals,
  });
  try {
    // Checked before any input is read, so refused data never leaves the database.
    assertModelAllowed(provider.id, { allowExternal: deps.allowExternal });
    const loaded = await store.loadAgentInputs(step);
    inputVersionIds = loaded.inputs.map((input) => input.versionId);
    const caller = createModelCaller({
      provider,
      model,
      metadata: { initiativeId: step.initiativeId, stageKey: stage.key, agentRunId },
      registry: deps.tools,
      allowList: stage.agentTools ?? [],
      maxToolTurns: deps.maxToolTurns ?? MAX_TOOL_TURNS,
      onToolRefused: (refusal) => toolRefusals.push(refusal),
    });
    usage = caller.usage;
    const context = buildContext(step, agent, loaded, caller.callModel);
    const draft = await agent.draft(context);
    assertDraftFitsStage(draft, stage);
    const checks = await agent.selfCheck(draft, context);
    const result = await store.completeAgentRun({
      ...outcome(),
      artifacts: draft.artifacts,
      questions: [...draft.openQuestions, ...rubricQuestions(checks)],
      replacesQuestions: draft.replacesQuestions === true,
    });
    return { agentRunId, ...result };
  } catch (error) {
    try {
      await store.failAgentRun({ ...outcome(), errorCode: errorCode(error) });
    } catch (recordError) {
      // Keep the run's own error: it is the one the job retries or fails on.
      deps.logger?.error(
        { agentRunId, errorCode: errorCode(error), recordError },
        'could not record the failed agent run',
      );
    }
    throw error;
  }
}

/**
 * The stage definition for a key.
 * @param {ReadonlyArray<StageDefinition>} stages Stages.
 * @param {string} key Stage key.
 * @returns {StageDefinition} The stage.
 */
function stageFor(stages, key) {
  return /** @type {StageDefinition} */ (stages.find((stage) => stage.key === key));
}

/**
 * The agent the stage names.
 * @param {ReadonlyMap<string, StageAgent>} agents Agents by key.
 * @param {StageDefinition} stage Stage.
 * @returns {StageAgent} The agent.
 * @throws {AgentRunError} When no agent is registered for the stage.
 */
function agentFor(agents, stage) {
  const agent = agents.get(stage.agent);
  if (agent === undefined) {
    throw new AgentRunError(`No agent is registered for stage "${stage.key}"`, {
      reason: 'agent_not_found',
      retryable: false,
    });
  }
  return agent;
}

/**
 * What the agent drafts from.
 * @param {DraftingStep} step Step being drafted.
 * @param {StageAgent} agent Agent.
 * @param {import('../initiatives/index.js').AgentInputs} loaded Inputs, previous draft, feedback.
 * @param {StageContext['callModel']} callModel Model caller under the allow-list.
 * @returns {StageContext} The context.
 */
function buildContext(step, agent, loaded, callModel) {
  return {
    initiativeId: step.initiativeId,
    stageKey: step.stageKey,
    flags: step.flags,
    inputs: loaded.inputs,
    templateVersion: agent.templateVersion,
    priorFeedback: loaded.priorFeedback,
    previousDraft: loaded.previousDraft,
    answeredQuestions: loaded.answeredQuestions,
    unansweredQuestions: loaded.unansweredQuestions.filter(
      (each) => !each.question.startsWith(RUBRIC_PREFIX),
    ),
    callModel,
  };
}

/**
 * Refuse a draft that does not have exactly one non-empty artifact per stage output.
 * @param {DraftResult} draft Draft.
 * @param {StageDefinition} stage Stage.
 * @returns {void}
 * @throws {AgentRunError} When the draft does not fit the stage's outputs.
 */
function assertDraftFitsStage(draft, stage) {
  const types = draft.artifacts.map((artifact) => artifact.type);
  const exact =
    types.length === stage.outputs.length && stage.outputs.every((type) => types.includes(type));
  /** @type {(artifact: DraftArtifact) => boolean} */
  const wellFormed = (artifact) =>
    artifact.content.trim().length > 0 && FORMATS.has(artifact.format);
  if (!exact || !draft.artifacts.every(wellFormed)) {
    throw new AgentRunError(
      `The draft must have one non-empty artifact for each output of stage "${stage.key}"`,
      { reason: 'invalid_draft', retryable: false },
    );
  }
}

/**
 * A failed rubric check becomes a non-blocking open question, so a reviewer sees it.
 * @param {RubricCheck[]} checks Self-check results.
 * @returns {DraftQuestion[]} Questions for the failed checks.
 */
function rubricQuestions(checks) {
  return checks
    .filter((check) => !check.passed)
    .map((check) => {
      const detail = check.detail === undefined ? '' : ` (${check.detail})`;
      return { text: `${RUBRIC_PREFIX}${check.description}${detail}`, blocking: false };
    });
}

/**
 * The reason code recorded for a failed run. Never the message, which could carry content.
 * @param {unknown} error What was thrown.
 * @returns {string} Reason code.
 */
function errorCode(error) {
  if (error instanceof AgentRunError) {
    return error.reason;
  }
  if (error instanceof ProviderError) {
    return `provider_${error.reason}`;
  }
  return 'internal_error';
}
