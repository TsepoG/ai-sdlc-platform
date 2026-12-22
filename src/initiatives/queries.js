// @ts-check
import { listAuditEvents } from '../audit/index.js';
import { withReadSnapshot } from '../db/index.js';
import { NotFoundError } from '../errors/index.js';
import { AGENT_RUN_JOB_TYPE } from '../jobs/index.js';

/** @import { WorkflowDeps } from './context.js' */
/** @import { StoredAuditEvent } from '../audit/index.js' */

/**
 * @typedef {object} InitiativeView
 * @property {string} id Initiative ID.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string} status Status.
 * @property {string} currentStageKey Current stage.
 * @property {Record<string, boolean>} flags Flags.
 * @property {string} requesterId Who raised it.
 * @property {StageRunView[]} stageRuns Stage runs, oldest first.
 */

/**
 * @typedef {object} StageRunView
 * @property {string} id Stage run ID.
 * @property {string} stageKey Stage key.
 * @property {number} attempt Attempt.
 * @property {string} state State.
 * @property {string | null} inputPackageId Upstream package it started from.
 * @property {{ id: string, stepKey: string, stepType: string, cycle: number, state: string, packageId: string | null }[]} steps
 *   Step runs of every cycle, in order.
 * @property {{ id: string, stepRunId: string, packageId: string, approverRole: string, state: string, dueAt: string | null }[]} gates
 *   Gate runs.
 * @property {{ id: string, type: string, title: string, isOutput: boolean, latestVersionId: string | null, latestNumber: number | null }[]} artifacts
 *   Artifacts with their latest version; `isOutput` marks the stage's outputs (the rest are its
 *   inputs).
 * @property {QuestionView[]} questions Open questions raised on the run's versions, oldest first.
 * @property {{ id: string, packageHash: string, status: string, versionIds: string[] }[]} packages
 *   Review packages.
 * @property {AgentStatusView | null} agent What the stage agent is doing, or null when it has
 *   never been asked to draft for this run.
 */

/**
 * @typedef {object} QuestionView
 * @property {string} id Question ID.
 * @property {string} versionId Version it was raised on.
 * @property {string} artifactId That version's artifact.
 * @property {string} text The question.
 * @property {boolean} blocking Whether it blocks submission.
 * @property {'open' | 'answered'} status Status.
 * @property {string | null} answer The answer, once given.
 */

/**
 * @typedef {object} AgentStatusView
 * @property {'queued' | 'running' | 'succeeded' | 'failed' | 'superseded' | 'paused'} status
 *   `paused`: its drafting step stopped after the agent failed for good, until someone re-runs
 *   it; `queued`: a run waits on the job worker (including a retry); `superseded`: the stage moved
 *   on before the draft arrived, so it was discarded.
 * @property {AgentRunSummary | null} latestRun The latest run, when one has started.
 */

/**
 * @typedef {object} AgentRunSummary
 * @property {string} status Its own status.
 * @property {string} provider Provider.
 * @property {string} model Model.
 * @property {number} tokensIn Input tokens.
 * @property {number} tokensOut Output tokens.
 * @property {number} costUsd Cost in US dollars.
 * @property {string | null} errorCode Why it failed, when it did.
 * @property {string} createdAt ISO timestamp.
 */

/**
 * The stage agent's status for one stage run, from the facts the query gathered.
 * @param {{ paused: boolean, queued: boolean, status: string | null, provider: string, model: string, tokens_in: number, tokens_out: number, cost_usd: string, error_code: string | null, created_at: Date | null }} row
 *   Whether a step is paused or a job is waiting, and the latest run's columns (null when none).
 * @returns {AgentStatusView | null} The status, or null when the agent was never asked.
 */
export function agentStatus(row) {
  const latestRun =
    row.status === null
      ? null
      : {
          status: row.status,
          provider: row.provider,
          model: row.model,
          tokensIn: row.tokens_in,
          tokensOut: row.tokens_out,
          costUsd: Number(row.cost_usd),
          errorCode: row.error_code,
          createdAt: /** @type {Date} */ (row.created_at).toISOString(),
        };
  if (row.paused) {
    return { status: 'paused', latestRun };
  }
  if (row.status === 'running') {
    return { status: 'running', latestRun };
  }
  if (row.queued) {
    return { status: 'queued', latestRun };
  }
  if (latestRun === null) {
    return null;
  }
  return {
    status: /** @type {AgentStatusView['status']} */ (latestRun.status),
    latestRun,
  };
}

/**
 * Read an Initiative with its stage runs, steps, gates, artifacts, packages and agent status.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @returns {Promise<InitiativeView>} The Initiative.
 * @throws {NotFoundError} When it does not exist.
 */
export function getInitiative(deps, initiativeId) {
  // One snapshot, so the stage runs, steps, gates and packages always agree with each other.
  return withReadSnapshot(deps.pool, async (db) => {
    const { rows } = await db.query(
      `SELECT id, key, title, status, current_stage_key, flags, requester_id FROM initiatives
         WHERE id = $1`,
      [initiativeId],
    );
    if (rows.length === 0) {
      throw new NotFoundError('Initiative not found');
    }
    // One connection runs one query at a time, so read the parts in turn.
    const runs = await db.query(
      `SELECT id, stage_key, attempt, state, input_package_id FROM stage_runs
         WHERE initiative_id = $1 ORDER BY started_at, attempt`,
      [initiativeId],
    );
    const steps = await db.query(
      `SELECT s.id, s.stage_run_id, s.step_key, s.step_type, s.cycle, s.state, s.package_id
         FROM step_runs s JOIN stage_runs r ON r.id = s.stage_run_id
         WHERE r.initiative_id = $1 ORDER BY s.cycle, s.position`,
      [initiativeId],
    );
    const gates = await db.query(
      `SELECT g.id, g.step_run_id, g.package_id, g.approver_role, g.state, g.due_at, s.stage_run_id
         FROM gate_runs g JOIN step_runs s ON s.id = g.step_run_id
         JOIN stage_runs r ON r.id = s.stage_run_id WHERE r.initiative_id = $1 ORDER BY g.opened_at`,
      [initiativeId],
    );
    const artifacts = await db.query(
      `SELECT a.id, a.stage_run_id, a.type, a.title, latest.id AS version_id, latest.number
         FROM artifacts a
         LEFT JOIN LATERAL (SELECT id, number FROM artifact_versions WHERE artifact_id = a.id
                            ORDER BY number DESC LIMIT 1) latest ON true
         WHERE a.initiative_id = $1 ORDER BY a.created_at, a.type`,
      [initiativeId],
    );
    const packages = await db.query(
      `SELECT p.id, p.stage_run_id, p.package_hash, p.status,
           array_agg(pv.version_id ORDER BY pv.version_id) AS version_ids
         FROM review_packages p JOIN stage_runs r ON r.id = p.stage_run_id
         JOIN review_package_versions pv ON pv.package_id = p.id
         WHERE r.initiative_id = $1 GROUP BY p.id ORDER BY p.submitted_at`,
      [initiativeId],
    );
    const questions = await db.query(
      `SELECT q.id, q.version_id, q.text, q.blocking, q.status, q.answer, a.id AS artifact_id,
           a.stage_run_id
         FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
         JOIN artifacts a ON a.id = v.artifact_id
         WHERE a.initiative_id = $1 AND q.status <> 'superseded'
         ORDER BY q.blocking DESC, q.position, q.created_at, q.id`,
      [initiativeId],
    );
    const agents = await db.query(
      `SELECT r.id AS stage_run_id,
           EXISTS (SELECT 1 FROM step_runs s WHERE s.stage_run_id = r.id AND s.state = 'paused')
             AS paused,
           EXISTS (SELECT 1 FROM jobs j WHERE j.type = $2 AND j.payload->>'stageRunId' = r.id::text
             AND j.status IN ('pending', 'running')) AS queued,
           latest.status, latest.provider, latest.model, latest.tokens_in, latest.tokens_out,
           latest.cost_usd, latest.error_code, latest.created_at
         FROM stage_runs r
         LEFT JOIN LATERAL (SELECT * FROM agent_runs WHERE stage_run_id = r.id
                            ORDER BY created_at DESC, id DESC LIMIT 1) latest ON true
         WHERE r.initiative_id = $1`,
      [initiativeId, AGENT_RUN_JOB_TYPE],
    );
    const outputsByStage = new Map(deps.stages.map((stage) => [stage.key, stage.outputs]));
    const agentByRun = new Map(agents.rows.map((row) => [row.stage_run_id, agentStatus(row)]));
    const initiative = rows[0];
    return {
      id: initiative.id,
      key: initiative.key,
      title: initiative.title,
      status: initiative.status,
      currentStageKey: initiative.current_stage_key,
      flags: initiative.flags,
      requesterId: initiative.requester_id,
      stageRuns: runs.rows.map((run) => ({
        id: run.id,
        stageKey: run.stage_key,
        attempt: run.attempt,
        state: run.state,
        inputPackageId: run.input_package_id,
        steps: steps.rows
          .filter((step) => step.stage_run_id === run.id)
          .map((step) => ({
            id: step.id,
            stepKey: step.step_key,
            stepType: step.step_type,
            cycle: step.cycle,
            state: step.state,
            packageId: step.package_id,
          })),
        gates: gates.rows
          .filter((gate) => gate.stage_run_id === run.id)
          .map((gate) => ({
            id: gate.id,
            stepRunId: gate.step_run_id,
            packageId: gate.package_id,
            approverRole: gate.approver_role,
            state: gate.state,
            dueAt: gate.due_at?.toISOString() ?? null,
          })),
        artifacts: artifacts.rows
          .filter((artifact) => artifact.stage_run_id === run.id)
          .map((artifact) => ({
            id: artifact.id,
            type: artifact.type,
            title: artifact.title,
            isOutput: (outputsByStage.get(run.stage_key) ?? []).includes(artifact.type),
            latestVersionId: artifact.version_id,
            latestNumber: artifact.number,
          })),
        packages: packages.rows
          .filter((pkg) => pkg.stage_run_id === run.id)
          .map((pkg) => ({
            id: pkg.id,
            packageHash: pkg.package_hash,
            status: pkg.status,
            versionIds: pkg.version_ids,
          })),
        questions: questions.rows
          .filter((question) => question.stage_run_id === run.id)
          .map((question) => ({
            id: question.id,
            versionId: question.version_id,
            artifactId: question.artifact_id,
            text: question.text,
            blocking: question.blocking,
            status: question.status,
            answer: question.answer,
          })),
        agent: agentByRun.get(run.id) ?? null,
      })),
    };
  });
}

/**
 * The Initiative's audit trail, oldest first.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {string} initiativeId Initiative ID.
 * @returns {Promise<StoredAuditEvent[]>} Its audit events.
 * @throws {NotFoundError} When the Initiative does not exist.
 */
export async function getTimeline(deps, initiativeId) {
  const { rows } = await deps.pool.query('SELECT 1 FROM initiatives WHERE id = $1', [initiativeId]);
  if (rows.length === 0) {
    throw new NotFoundError('Initiative not found');
  }
  return listAuditEvents(deps.pool, { initiativeId });
}
