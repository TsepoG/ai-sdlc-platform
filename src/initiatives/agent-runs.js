// @ts-check
// Database side of an agent run: claim the drafting step, load the agent's inputs, and record
// the result. The model call happens between these, outside any transaction.
import { randomUUID } from 'node:crypto';
import { InvalidTransitionError, NotFoundError } from '../errors/index.js';
import { AGENT_RUN_JOB_TYPE, AGENT_RUN_MAX_ATTEMPTS, enqueueJob } from '../jobs/index.js';
import { audit, lockInitiative, workflowTransaction } from './context.js';
import { queueNotification } from './notify.js';
import { stageByKey } from './plan.js';
import { loadUnansweredQuestions, saveDraftQuestions } from './redraft-questions.js';
import { insertVersion } from './versions.js';

/** @import { Actor, WorkflowDeps } from './context.js' */
/** @import { DraftArtifact, DraftQuestion, PreviousDraft, StageInputVersion, Usage } from '../ai/index.js' */
/** @import { StageDefinition } from '../stages/index.js' */

/**
 * @typedef {object} DraftingStep
 * @property {string} initiativeId Initiative.
 * @property {string} stageRunId Stage run.
 * @property {string} stageKey Stage.
 * @property {number} cycle Current cycle.
 * @property {string} stepRunId The running drafting step.
 * @property {Readonly<Record<string, boolean>>} flags Initiative flags.
 */

/**
 * @typedef {object} AgentRunStart
 * @property {DraftingStep} step What the run drafts for.
 * @property {string} agentKey Agent key.
 * @property {string} agentVersion Agent version.
 * @property {string} templateVersion Prompt template version.
 * @property {string} provider Provider ID the route resolved to.
 * @property {string} model Model the route resolved to.
 * @property {string} [jobId] Job that started the run, if a job did.
 */

/**
 * @typedef {object} ToolRefusalRecord
 * @property {string} name Tool the model asked for.
 * @property {string} reason Why it was refused.
 */

/**
 * @typedef {object} AgentRunOutcome
 * @property {string} agentRunId Agent run.
 * @property {DraftingStep} step What the run drafted for.
 * @property {string} agentKey Agent key (its actor ID).
 * @property {string[]} inputVersionIds Versions the agent read.
 * @property {Usage} usage Tokens and cost of every model call.
 * @property {number} durationMs How long the run took.
 * @property {ToolRefusalRecord[]} toolRefusals Tool calls the runtime refused.
 */

/**
 * @typedef {object} AgentInputs
 * @property {StageInputVersion[]} inputs Approved upstream versions and the versions supplied
 *   with the stage run (for the first stage, the request and notes).
 * @property {PreviousDraft[]} previousDraft Latest version of each output, if any.
 * @property {string[]} priorFeedback Feedback from "request changes" decisions, oldest first.
 * @property {import('../ai/index.js').AnsweredQuestion[]} answeredQuestions Answered open
 *   questions on this stage run's versions, oldest answer first, with a neutral label for who
 *   answered.
 * @property {import('../ai/index.js').UnansweredQuestion[]} unansweredQuestions Questions still
 *   open or deferred on this stage run's versions, most important first.
 */

/** How the model is told who answered: people are never named or identified to it. */
export const ANSWERED_BY = Object.freeze({ user: 'a reviewer', other: 'the platform' });

/**
 * The step of a stage that the agent drafts, by definition.
 * @param {StageDefinition} stage Stage definition.
 * @param {string} stepKey Step key.
 * @returns {boolean} Whether the agent drafts that step.
 */
function isDraftingStep(stage, stepKey) {
  const step = stage.steps.find((each) => each.key === stepKey);
  return step?.type === 'work' && step.agentDrafts === true;
}

/**
 * The current cycle's agent-drafted step, with its state, or undefined when the stage run is no
 * longer active or has no such step.
 * @param {import('pg').Pool | import('pg').PoolClient} db Pool or transaction.
 * @param {WorkflowDeps} deps Dependencies (for the stages).
 * @param {string} stageRunId Stage run.
 * @returns {Promise<(DraftingStep & { state: string }) | undefined>} The step.
 * @throws {NotFoundError} When the stage run does not exist.
 */
async function currentDraftingStep(db, deps, stageRunId) {
  const { rows: runs } = await db.query(
    `SELECT r.initiative_id, r.stage_key, r.state, i.flags FROM stage_runs r
     JOIN initiatives i ON i.id = r.initiative_id WHERE r.id = $1`,
    [stageRunId],
  );
  if (runs.length === 0) {
    throw new NotFoundError('Stage run not found');
  }
  const run = runs[0];
  if (run.state !== 'active') {
    return undefined;
  }
  const stage = stageByKey(deps.stages, run.stage_key);
  const { rows: steps } = await db.query(
    `SELECT id, step_key, cycle, state FROM step_runs WHERE stage_run_id = $1
       AND cycle = (SELECT max(cycle) FROM step_runs WHERE stage_run_id = $1)`,
    [stageRunId],
  );
  const step = steps.find((each) => isDraftingStep(stage, each.step_key));
  return step === undefined
    ? undefined
    : {
        initiativeId: run.initiative_id,
        stageRunId,
        stageKey: run.stage_key,
        cycle: step.cycle,
        stepRunId: step.id,
        flags: run.flags,
        state: step.state,
      };
}

/**
 * Find the drafting step an agent run would draft for: the running agent-drafted step of the
 * stage run's current cycle.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<DraftingStep>} The step.
 * @throws {NotFoundError} When the stage run does not exist.
 * @throws {InvalidTransitionError} When no agent-drafted step is running.
 */
export async function findDraftingStep(deps, stageRunId) {
  const found = await currentDraftingStep(deps.pool, deps, stageRunId);
  if (found === undefined || found.state !== 'running') {
    throw new InvalidTransitionError('No agent drafting step is running in this stage run');
  }
  return {
    initiativeId: found.initiativeId,
    stageRunId: found.stageRunId,
    stageKey: found.stageKey,
    cycle: found.cycle,
    stepRunId: found.stepRunId,
    flags: found.flags,
  };
}

/**
 * Whether the run's step is still the running drafting step of the current cycle.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {DraftingStep} step Step the run drafts for.
 * @returns {Promise<boolean>} Whether it may still write.
 */
async function stillDrafting(tx, deps, step) {
  const found = await currentDraftingStep(tx, deps, step.stageRunId);
  return found?.stepRunId === step.stepRunId && found.state === 'running';
}

/**
 * Record a new agent run as running, after checking its step is still drafting.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {AgentRunStart} start Step, agent, template and route.
 * @returns {Promise<{ agentRunId: string }>} The new run.
 * @throws {InvalidTransitionError} When the step is no longer drafting.
 */
export function startAgentRun(deps, start) {
  const { step } = start;
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, step.initiativeId);
    if (!(await stillDrafting(tx, deps, step))) {
      throw new InvalidTransitionError('The drafting step is no longer running');
    }
    const now = deps.now();
    const { rows } = await tx.query(
      `INSERT INTO agent_runs (stage_run_id, agent_key, agent_version, provider, model,
         template_version, status, cycle, started_at, created_at, job_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'running', $7, $8, $8, $9) RETURNING id`,
      [
        step.stageRunId,
        start.agentKey,
        start.agentVersion,
        start.provider,
        start.model,
        start.templateVersion,
        step.cycle,
        now,
        start.jobId ?? null,
      ],
    );
    const agentRunId = rows[0].id;
    audit(
      tx,
      deps,
      agentActor(start.agentKey),
      'agent_run.started',
      { type: 'agent_run', id: agentRunId },
      step.initiativeId,
      {
        stageRunId: step.stageRunId,
        cycle: step.cycle,
        agentVersion: start.agentVersion,
        templateVersion: start.templateVersion,
        provider: start.provider,
        model: start.model,
      },
    );
    return { agentRunId };
  });
}

/**
 * The agent's service identity.
 * @param {string} agentKey Agent key.
 * @returns {Actor} Actor.
 */
function agentActor(agentKey) {
  return { type: 'agent', id: agentKey };
}

/**
 * @typedef {object} VersionRow
 * @property {string} id Version ID.
 * @property {string} type Artifact type.
 * @property {string} content_hash Content hash.
 * @property {string} content_key Content key.
 */

/**
 * Latest version of every artifact in a stage run.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<VersionRow[]>} One row per artifact that has a version, by type.
 */
async function latestVersions(deps, stageRunId) {
  const { rows } = await deps.pool.query(
    `SELECT DISTINCT ON (a.id) v.id, a.type, v.content_hash, v.content_key
     FROM artifacts a JOIN artifact_versions v ON v.artifact_id = a.id
     WHERE a.stage_run_id = $1 ORDER BY a.id, v.number DESC`,
    [stageRunId],
  );
  return rows.sort((a, b) => a.type.localeCompare(b.type));
}

/**
 * Load what the agent drafts from: the approved upstream package, the versions supplied with the
 * stage run that are not its outputs, the current drafts of its outputs, reviewer feedback and the
 * questions people have and have not answered. Questions on any version of the stage run's artifacts
 * count, so one answered before the first draft (on the request) is included too.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {DraftingStep} step Step being drafted.
 * @returns {Promise<AgentInputs>} Inputs, previous draft and feedback.
 */
export async function loadAgentInputs(deps, step) {
  const outputs = stageByKey(deps.stages, step.stageKey).outputs;
  const { rows: upstream } = await deps.pool.query(
    `SELECT v.id, a.type, v.content_hash, v.content_key
     FROM stage_runs r JOIN review_package_versions pv ON pv.package_id = r.input_package_id
     JOIN artifact_versions v ON v.id = pv.version_id JOIN artifacts a ON a.id = v.artifact_id
     WHERE r.id = $1 ORDER BY a.type`,
    [step.stageRunId],
  );
  const own = await latestVersions(deps, step.stageRunId);
  const supplied = own.filter((row) => !outputs.includes(row.type));
  const drafts = own.filter((row) => outputs.includes(row.type));
  const { rows: feedback } = await deps.pool.query(
    `SELECT d.feedback FROM decisions d JOIN gate_runs g ON g.id = d.gate_run_id
     JOIN step_runs s ON s.id = g.step_run_id
     WHERE s.stage_run_id = $1 AND d.outcome = 'request_changes' AND d.feedback IS NOT NULL
     ORDER BY d.decided_at`,
    [step.stageRunId],
  );
  // Who answered comes from the answer's audit event, as a label only: the ID is never selected.
  const { rows: answered } = await deps.pool.query(
    `SELECT q.text, q.answer,
       EXISTS (SELECT 1 FROM audit_events e
               WHERE e.action = 'question.answered' AND e.entity_type = 'open_question'
                 AND e.entity_id = q.id::text AND e.actor_type = 'user') AS by_user
     FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
     JOIN artifacts a ON a.id = v.artifact_id
     WHERE a.stage_run_id = $1 AND q.status = 'answered'
     ORDER BY q.answered_at, q.id`,
    [step.stageRunId],
  );
  /** @type {(row: VersionRow) => Promise<string>} */
  const read = (row) => deps.contentStore.get(row.content_key);
  return {
    inputs: await Promise.all(
      [...upstream, ...supplied].map(async (row) => ({
        type: row.type,
        versionId: row.id,
        contentHash: row.content_hash,
        content: await read(row),
      })),
    ),
    previousDraft: await Promise.all(
      drafts.map(async (row) => ({ type: row.type, versionId: row.id, content: await read(row) })),
    ),
    priorFeedback: feedback.map((row) => row.feedback),
    answeredQuestions: answered.map((row) => ({
      question: row.text,
      answer: row.answer,
      answeredBy: row.by_user ? ANSWERED_BY.user : ANSWERED_BY.other,
    })),
    unansweredQuestions: await loadUnansweredQuestions(deps, step.stageRunId),
  };
}

/**
 * Audit each refused tool call.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {AgentRunOutcome} outcome Run outcome.
 * @returns {void}
 */
function auditRefusals(tx, deps, outcome) {
  for (const refusal of outcome.toolRefusals) {
    audit(
      tx,
      deps,
      agentActor(outcome.agentKey),
      'agent_run.tool_refused',
      { type: 'agent_run', id: outcome.agentRunId },
      outcome.step.initiativeId,
      { tool: refusal.name, reason: refusal.reason },
    );
  }
}

/**
 * Write the run's end state.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {AgentRunOutcome} outcome Run outcome.
 * @param {{ status: string, errorCode: string | null, outputVersionIds: string[] }} end How it ended.
 * @returns {Promise<void>}
 */
async function finishRunRow(tx, deps, outcome, { status, errorCode, outputVersionIds }) {
  await tx.query(
    `UPDATE agent_runs SET status = $2, error_code = $3, input_version_ids = $4,
       output_version_ids = $5, tokens_in = $6, tokens_out = $7, cost_usd = $8, duration_ms = $9,
       completed_at = $10
     WHERE id = $1`,
    [
      outcome.agentRunId,
      status,
      errorCode,
      outcome.inputVersionIds,
      outputVersionIds,
      outcome.usage.inputTokens,
      outcome.usage.outputTokens,
      outcome.usage.costUsd,
      Math.round(outcome.durationMs),
      deps.now(),
    ],
  );
  audit(
    tx,
    deps,
    agentActor(outcome.agentKey),
    `agent_run.${status}`,
    { type: 'agent_run', id: outcome.agentRunId },
    outcome.step.initiativeId,
    {
      ...(errorCode === null ? {} : { errorCode }),
      outputVersionIds,
      tokensIn: outcome.usage.inputTokens,
      tokensOut: outcome.usage.outputTokens,
      costUsd: outcome.usage.costUsd,
      durationMs: Math.round(outcome.durationMs),
    },
  );
  auditRefusals(tx, deps, outcome);
}

/**
 * Save a successful draft: one agent-authored version per output, the open questions and the
 * finished run, with their audit events, in one transaction. If the step stopped drafting while
 * the agent worked (the stage moved on), nothing is saved and the run is marked superseded.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {AgentRunOutcome & { artifacts: DraftArtifact[], questions: DraftQuestion[], replacesQuestions?: boolean }} outcome
 *   The run, its drafted artifacts and questions, and whether those replace the agent's earlier
 *   non-blocking questions.
 * @returns {Promise<{ status: 'succeeded' | 'superseded', outputVersionIds: string[] }>} Result.
 */
export async function completeAgentRun(deps, outcome) {
  const { step } = outcome;
  const stored = await Promise.all(
    outcome.artifacts.map((artifact) => deps.contentStore.put(artifact.content)),
  );
  const previous = await latestVersions(deps, step.stageRunId);
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, step.initiativeId);
    if (!(await stillDrafting(tx, deps, step))) {
      await finishRunRow(tx, deps, outcome, {
        status: 'superseded',
        errorCode: null,
        outputVersionIds: [],
      });
      return { status: /** @type {const} */ ('superseded'), outputVersionIds: [] };
    }
    /** @type {Map<string, string>} */
    const versionByType = new Map();
    for (const [index, artifact] of outcome.artifacts.entries()) {
      const { rows } = await tx.query(
        'SELECT id FROM artifacts WHERE stage_run_id = $1 AND type = $2',
        [step.stageRunId, artifact.type],
      );
      const earlier = previous.filter((row) => row.type === artifact.type).map((row) => row.id);
      const version = await insertVersion(tx, deps, agentActor(outcome.agentKey), {
        artifactId: rows[0].id,
        initiativeId: step.initiativeId,
        stored: stored[index],
        format: /** @type {'markdown' | 'text' | 'json'} */ (artifact.format),
        sourceVersionIds: [...outcome.inputVersionIds, ...earlier],
      });
      versionByType.set(artifact.type, version.id);
    }
    const firstVersionId = /** @type {string} */ (versionByType.get(outcome.artifacts[0].type));
    await saveDraftQuestions(tx, deps, agentActor(outcome.agentKey), {
      initiativeId: step.initiativeId,
      stageRunId: step.stageRunId,
      agentRunId: outcome.agentRunId,
      questions: outcome.questions,
      replaces: outcome.replacesQuestions === true,
      versionFor: (question) => versionByType.get(question.artifactType ?? '') ?? firstVersionId,
    });
    const outputVersionIds = [...versionByType.values()];
    await finishRunRow(tx, deps, outcome, {
      status: 'succeeded',
      errorCode: null,
      outputVersionIds,
    });
    await queueNotification(tx, deps, {
      kind: 'draft_ready',
      initiativeId: step.initiativeId,
      stageKey: step.stageKey,
      actor: agentActor(outcome.agentKey),
      eventId: outcome.agentRunId,
    });
    return { status: /** @type {const} */ ('succeeded'), outputVersionIds };
  });
}

/**
 * Record a failed run with the usage it spent. Only a reason code is stored and audited, never
 * an error message, which could carry model output or input content.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {AgentRunOutcome & { errorCode: string }} outcome The run and why it failed.
 * @returns {Promise<void>}
 */
export function failAgentRun(deps, outcome) {
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, outcome.step.initiativeId);
    await finishRunRow(tx, deps, outcome, {
      status: 'failed',
      errorCode: outcome.errorCode,
      outputVersionIds: [],
    });
  });
}

/**
 * Whether a job already drafted: one of its runs succeeded or was superseded. A retried job
 * (its worker died after the run finished) then has nothing left to do.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} jobId Job.
 * @returns {Promise<boolean>} True when the job's run already finished.
 */
export async function jobAlreadyDrafted(deps, jobId) {
  const { rows } = await deps.pool.query(
    `SELECT 1 FROM agent_runs WHERE job_id = $1 AND status IN ('succeeded', 'superseded')`,
    [jobId],
  );
  return rows.length > 0;
}

/** The platform's own identity, for steps it pauses when an agent keeps failing. */
/** @type {import('./context.js').AuditActor} */
const RUNTIME_ACTOR = { type: 'system', id: 'agent-runtime' };

/**
 * Pause the drafting step of a cycle after its agent failed for good, so a person can re-run
 * it (core-design section 5: an agent error pauses the step and never reworks upstream). Does
 * nothing when the step is no longer running in that cycle.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {{ stageRunId: string, cycle: number }} target Stage run and cycle.
 * @returns {Promise<boolean>} Whether a step was paused.
 */
export async function pauseDraftingStep(deps, { stageRunId, cycle }) {
  const { rows } = await deps.pool.query('SELECT initiative_id FROM stage_runs WHERE id = $1', [
    stageRunId,
  ]);
  if (rows.length === 0) {
    return false;
  }
  const initiativeId = rows[0].initiative_id;
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, initiativeId);
    const step = await currentDraftingStep(tx, deps, stageRunId);
    if (step === undefined || step.cycle !== cycle || step.state !== 'running') {
      return false;
    }
    await tx.query(`UPDATE step_runs SET state = 'paused' WHERE id = $1`, [step.stepRunId]);
    audit(
      tx,
      deps,
      RUNTIME_ACTOR,
      'step_run.paused',
      { type: 'step_run', id: step.stepRunId },
      initiativeId,
      { stageRunId, cycle, reason: 'agent_failed' },
    );
    await queueNotification(tx, deps, {
      kind: 'drafting_paused',
      initiativeId,
      stageKey: step.stageKey,
      actor: RUNTIME_ACTOR,
      eventId: `${step.stepRunId}:${cycle}`,
    });
    return true;
  });
}

/**
 * Ask for the stage agent to draft again: resume a paused drafting step, or re-draft a running
 * one, by queueing a new agent-run job. Refused while one is already queued or running.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} stageRunId Stage run.
 * @param {Actor} actor Who asked.
 * @returns {Promise<{ jobId: string }>} The queued job.
 * @throws {NotFoundError} When the stage run does not exist.
 * @throws {InvalidTransitionError} When no drafting step can be re-run, or a run is queued.
 */
export async function requestAgentRun(deps, stageRunId, actor) {
  const found = await currentDraftingStep(deps.pool, deps, stageRunId);
  if (found === undefined || !['running', 'paused'].includes(found.state)) {
    throw new InvalidTransitionError('No agent drafting step is running or paused');
  }
  return workflowTransaction(deps, async (tx) => {
    await lockInitiative(tx, found.initiativeId);
    const step = await currentDraftingStep(tx, deps, stageRunId);
    if (step?.stepRunId !== found.stepRunId || !['running', 'paused'].includes(step.state)) {
      throw new InvalidTransitionError('The drafting step changed; try again');
    }
    const { rows: queued } = await tx.query(
      `SELECT 1 FROM jobs WHERE type = $1 AND payload->>'stageRunId' = $2
         AND status IN ('pending', 'running')`,
      [AGENT_RUN_JOB_TYPE, stageRunId],
    );
    if (queued.length > 0) {
      throw new InvalidTransitionError('An agent run is already queued for this stage run');
    }
    const entity = { type: /** @type {const} */ ('step_run'), id: step.stepRunId };
    if (step.state === 'paused') {
      await tx.query(`UPDATE step_runs SET state = 'running' WHERE id = $1`, [step.stepRunId]);
      audit(tx, deps, actor, 'step_run.resumed', entity, step.initiativeId, { stageRunId });
    }
    const job = await enqueueJob(
      tx,
      {
        type: AGENT_RUN_JOB_TYPE,
        payload: { initiativeId: step.initiativeId, stageRunId, cycle: step.cycle },
        idempotencyKey: `agent-run:${stageRunId}:${step.cycle}:rerun:${randomUUID()}`,
        maxAttempts: AGENT_RUN_MAX_ATTEMPTS,
      },
      { now: deps.now },
    );
    audit(tx, deps, actor, 'agent_run.requested', entity, step.initiativeId, {
      stageRunId,
      cycle: step.cycle,
      jobId: job.id,
    });
    return { jobId: job.id };
  });
}
