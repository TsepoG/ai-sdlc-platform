// @ts-check
// The agent-run job handler: runs the stage agent for the cycle that queued the job, and pauses
// the drafting step once the job has failed for good.
import { InvalidTransitionError, ValidationError } from '../errors/index.js';
import { runStageAgent } from './runtime.js';

/** @import { AgentRuntimeDeps } from './runtime.js' */
/** @import { AgentRunJobPayload, JobHandlerWithFailure } from '../jobs/index.js' */

/**
 * @typedef {object} HandlerLogger
 * @property {(...args: unknown[]) => void} info Info log.
 */

/**
 * Check a job payload.
 * @param {Record<string, unknown>} payload Payload.
 * @returns {AgentRunJobPayload} The payload.
 * @throws {ValidationError} When it is not an agent-run payload (never retried).
 */
function parsePayload(payload) {
  const { initiativeId, stageRunId, cycle } = payload;
  if (
    typeof initiativeId !== 'string' ||
    typeof stageRunId !== 'string' ||
    typeof cycle !== 'number'
  ) {
    throw Object.assign(new ValidationError('Invalid agent-run job payload'), { retryable: false });
  }
  return { initiativeId, stageRunId, cycle };
}

/**
 * Create the agent-run job handler.
 * @param {AgentRuntimeDeps} runtime Runtime dependencies.
 * @param {HandlerLogger} logger Logger.
 * @returns {JobHandlerWithFailure} Handler.
 */
export function createAgentRunHandler(runtime, logger) {
  return {
    async run(payload, { jobId }) {
      const { stageRunId, cycle } = parsePayload(payload);
      if (await runtime.store.jobAlreadyDrafted(jobId)) {
        logger.info({ jobId, stageRunId }, 'agent run already finished for this job');
        return;
      }
      try {
        const step = await runtime.store.findDraftingStep(stageRunId);
        if (step.cycle !== cycle) {
          logger.info({ jobId, stageRunId, cycle }, 'agent run skipped: a newer cycle started');
          return;
        }
      } catch (error) {
        if (error instanceof InvalidTransitionError) {
          // The stage moved on (someone submitted, or it was reworked): nothing to draft.
          logger.info({ jobId, stageRunId }, 'agent run skipped: the step is no longer drafting');
          return;
        }
        throw error;
      }
      await runStageAgent(runtime, stageRunId, { jobId });
    },
    async onFailed(payload) {
      const { stageRunId, cycle } = parsePayload(payload);
      await runtime.store.pauseDraftingStep({ stageRunId, cycle });
    },
  };
}
