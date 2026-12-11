// @ts-check
// The agent-run job: queued when a drafting step starts, run by the agent runtime.

/** Job type of an agent run. */
export const AGENT_RUN_JOB_TYPE = 'agent-run';

/**
 * Attempts per agent-run job. With the provider SDK's own two retries per call, a failing run
 * makes at most six model calls before its drafting step is paused.
 */
export const AGENT_RUN_MAX_ATTEMPTS = 2;

/**
 * @typedef {object} AgentRunJobPayload
 * @property {string} initiativeId Initiative (for the job's audit events).
 * @property {string} stageRunId Stage run to draft for.
 * @property {number} cycle Cycle whose drafting step queued the job.
 */
