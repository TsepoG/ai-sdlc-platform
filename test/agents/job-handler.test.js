// @ts-check
// Agent runs as jobs, against PostgreSQL: queued when drafting starts, retried, paused after
// the last attempt, and re-run on request. Providers are local doubles; no model is called.
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BRIEF_AGENT_KEY,
  createBriefAgent,
  loadBriefTemplate,
} from '../../src/agents/brief/index.js';
import { createAgentRunHandler, createToolRegistry } from '../../src/agents/index.js';
import { createStubProvider } from '../../src/ai/index.js';
import { InvalidTransitionError, ProviderError } from '../../src/errors/index.js';
import { createAgentRunStore } from '../../src/initiatives/index.js';
import { AGENT_RUN_JOB_TYPE, createJobWorker, enqueueJob } from '../../src/jobs/index.js';
import { NOTIFY_JOB_TYPE } from '../../src/notifications/index.js';
import { withTransaction } from '../../src/db/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  READER,
  REVIEWER,
  withRoles,
} from '../initiatives/harness.js';

/** @import { ModelProvider } from '../../src/ai/index.js' */

const template = await loadBriefTemplate(join(import.meta.dirname, '../../config/templates'));
const quietLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** @type {import('../initiatives/harness.js').Harness} */
let harness;

beforeAll(async () => {
  harness = await createHarness();
});

afterAll(async () => {
  await harness.close();
});

afterEach(async () => {
  // Tests share one database: leave no queued job behind for the next test's worker.
  await drain(agentWorker(createStubProvider()));
});

/**
 * A provider that fails every call with a retryable provider error.
 * @returns {ModelProvider & { calls: number }} Provider.
 */
function failingProvider() {
  const provider = {
    id: 'stub',
    calls: 0,
    async complete() {
      provider.calls += 1;
      throw new ProviderError('Synthetic outage', { reason: 'overloaded', retryable: true });
    },
    capabilities: () => ({ toolUse: false, structuredOutput: true, maxContextTokens: 1 }),
  };
  return provider;
}

/**
 * The offline stub, recording every request it is sent.
 * @returns {{ provider: ModelProvider, requests: import('../../src/ai/index.js').CompletionRequest[] }}
 *   The provider and the requests it got.
 */
function recordingStub() {
  const stub = createStubProvider();
  /** @type {import('../../src/ai/index.js').CompletionRequest[]} */
  const requests = [];
  return {
    requests,
    provider: {
      ...stub,
      async complete(request) {
        requests.push(request);
        return stub.complete(request);
      },
    },
  };
}

/**
 * A job worker running agent-run jobs with the Brief agent on the given provider. Retries are
 * due at once.
 * @param {ModelProvider} provider Provider every stage resolves to.
 * @returns {ReturnType<typeof createJobWorker>} Worker.
 */
function agentWorker(provider) {
  const handler = createAgentRunHandler(
    {
      store: createAgentRunStore({
        pool: harness.db.pool,
        stages: harness.stages,
        contentStore: harness.contentStore,
      }),
      stages: harness.stages,
      agents: new Map([[BRIEF_AGENT_KEY, createBriefAgent(template)]]),
      providers: {
        register() {},
        resolve: () => ({ provider, model: 'stub-model' }),
        resolveFallback: () => ({ provider, model: 'stub-model' }),
      },
      tools: createToolRegistry(),
      allowExternal: false,
    },
    quietLogger,
  );
  return createJobWorker({
    pool: harness.db.pool,
    // Notices the runs queue are delivered nowhere here; test/initiatives/notify.test.js covers them.
    handlers: { [AGENT_RUN_JOB_TYPE]: handler, [NOTIFY_JOB_TYPE]: async () => {} },
    settings: {
      enabled: true,
      pollIntervalMs: 5,
      backoffBaseMs: 0,
      maxAttempts: 5,
      leaseMs: 60_000,
    },
    logger: quietLogger,
  });
}

/**
 * Create a Brief Initiative.
 * @returns {Promise<{ initiativeId: string, stageRunId: string }>} Its IDs.
 */
async function newInitiative() {
  const created = await harness.service.createInitiative(
    { title: 'Synthetic points', request: 'Customers want points.', notes: 'Pilot first.' },
    AUTHOR,
  );
  return {
    initiativeId: created.id,
    stageRunId: (await activeRun(harness, created.id, 'brief')).id,
  };
}

/**
 * Agent-run jobs of a stage run, oldest first.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<Array<Record<string, unknown>>>} Jobs.
 */
async function agentJobs(stageRunId) {
  const { rows } = await harness.db.pool.query(
    `SELECT id, status, attempts, max_attempts, idempotency_key, payload FROM jobs
     WHERE type = $1 AND payload->>'stageRunId' = $2 ORDER BY created_at, idempotency_key`,
    [AGENT_RUN_JOB_TYPE, stageRunId],
  );
  return rows;
}

/**
 * State of the drafting step in each cycle.
 * @param {string} initiativeId Initiative.
 * @returns {Promise<Array<[number, string]>>} Cycle and state.
 */
async function draftingStates(initiativeId) {
  const run = await activeRun(harness, initiativeId, 'brief');
  return run.steps
    .filter((step) => step.stepKey === 'draft-brief')
    .map((step) => [step.cycle, step.state]);
}

/**
 * Run the worker until it is idle.
 * @param {ReturnType<typeof createJobWorker>} worker Worker.
 * @returns {Promise<string[]>} Outcomes, idle excluded.
 */
async function drain(worker) {
  const outcomes = [];
  for (let outcome = await worker.runOnce(); outcome !== 'idle'; outcome = await worker.runOnce()) {
    outcomes.push(outcome);
  }
  return outcomes;
}

describe('queueing agent runs', () => {
  it('queues one agent run with two attempts when an Initiative is created', async () => {
    const { initiativeId, stageRunId } = await newInitiative();

    expect(await agentJobs(stageRunId)).toEqual([
      expect.objectContaining({
        status: 'pending',
        max_attempts: 2,
        idempotency_key: `agent-run:${stageRunId}:1`,
        payload: { initiativeId, stageRunId, cycle: 1 },
      }),
    ]);
  });

  it('queues a run for the new cycle when changes are requested, but not on resubmission', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    await drain(agentWorker(createStubProvider()));
    const run = await activeRun(harness, initiativeId, 'brief');
    const outputs = ['feature-hypothesis', 'user-journeys', 'nfrs', 'epics'];
    const versions = run.artifacts
      .filter((artifact) => outputs.includes(artifact.type))
      .map((artifact) => /** @type {string} */ (artifact.latestVersionId));
    const first = await harness.service.submitPackage(stageRunId, versions.slice(0, 1), AUTHOR);
    // A resubmission while the first package is open starts and completes a cycle in one go.
    const second = await harness.service.submitPackage(stageRunId, versions.slice(0, 2), AUTHOR);
    expect(first.packageHash).not.toBe(second.packageHash);
    expect((await agentJobs(stageRunId)).map((job) => job.idempotency_key)).toEqual([
      `agent-run:${stageRunId}:1`,
    ]);

    await harness.service.decide(
      /** @type {string} */ (second.gateRunId),
      { outcome: 'request_changes', packageHash: second.packageHash, feedback: 'More NFRs.' },
      withRoles(REVIEWER, ['product-owner']),
    );

    expect((await agentJobs(stageRunId)).map((job) => job.idempotency_key)).toEqual([
      `agent-run:${stageRunId}:1`,
      `agent-run:${stageRunId}:3`,
    ]);
  });
});

describe('running agent-run jobs', () => {
  it('drafts the Brief when the worker runs the job', async () => {
    const { initiativeId, stageRunId } = await newInitiative();

    // The run, then its draft-ready notice.
    expect(await drain(agentWorker(createStubProvider()))).toEqual(['done', 'done']);

    const run = await activeRun(harness, initiativeId, 'brief');
    const drafted = run.artifacts.filter((artifact) => artifact.latestVersionId !== null);
    expect(drafted.map((artifact) => artifact.type).sort()).toEqual([
      'business-request',
      'epics',
      'feature-hypothesis',
      'nfrs',
      'stakeholder-notes',
      'user-journeys',
    ]);
    const { rows } = await harness.db.pool.query(
      'SELECT job_id FROM agent_runs WHERE stage_run_id = $1',
      [stageRunId],
    );
    expect(rows).toEqual([{ job_id: (await agentJobs(stageRunId))[0].id }]);
    const { rows: notices } = await harness.db.pool.query(
      `SELECT payload->'notification' AS notification FROM jobs
       WHERE type = $1 AND payload->>'initiativeId' = $2`,
      [NOTIFY_JOB_TYPE, initiativeId],
    );
    expect(notices).toEqual([
      {
        notification: expect.objectContaining({
          kind: 'draft_ready',
          actor: 'agent',
          stageName: 'Brief',
        }),
      },
    ]);
  });

  it('pauses the drafting step after two failed attempts, then re-runs on request', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const provider = failingProvider();

    // Two failed attempts, then the drafting-paused notice.
    expect(await drain(agentWorker(provider))).toEqual(['retry', 'failed', 'done']);

    expect(provider.calls).toBe(2);
    expect(await draftingStates(initiativeId)).toEqual([[1, 'paused']]);
    const { rows: runs } = await harness.db.pool.query(
      'SELECT status, error_code FROM agent_runs WHERE stage_run_id = $1',
      [stageRunId],
    );
    expect(runs).toEqual([
      { status: 'failed', error_code: 'provider_overloaded' },
      { status: 'failed', error_code: 'provider_overloaded' },
    ]);
    const actions = (await harness.service.getTimeline(initiativeId, READER)).map((e) => e.action);
    expect(actions).toContain('step_run.paused');

    const { jobId } = await harness.service.requestAgentRun(stageRunId, AUTHOR);

    expect(await draftingStates(initiativeId)).toEqual([[1, 'running']]);
    expect(await drain(agentWorker(createStubProvider()))).toEqual(['done', 'done']);
    const rerun = (await agentJobs(stageRunId)).at(-1);
    expect(rerun).toMatchObject({ id: jobId, status: 'done', max_attempts: 2 });
    expect(rerun?.idempotency_key).toMatch(new RegExp(`^agent-run:${stageRunId}:1:rerun:`));
    const timeline = (await harness.service.getTimeline(initiativeId, READER)).map((e) => e.action);
    expect(timeline.slice(timeline.indexOf('step_run.resumed'))).toEqual(
      expect.arrayContaining(['step_run.resumed', 'agent_run.requested', 'agent_run.succeeded']),
    );
  });

  it('refuses a re-run while one is already queued', async () => {
    const { stageRunId } = await newInitiative();

    await expect(harness.service.requestAgentRun(stageRunId, AUTHOR)).rejects.toThrow(
      /already queued/,
    );
  });

  it('refuses a re-run once the step has been submitted', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    await drain(agentWorker(createStubProvider()));
    const run = await activeRun(harness, initiativeId, 'brief');
    const epics = run.artifacts.find((artifact) => artifact.type === 'epics');
    await harness.service.submitPackage(
      stageRunId,
      [/** @type {string} */ (epics?.latestVersionId)],
      AUTHOR,
    );

    await expect(harness.service.requestAgentRun(stageRunId, AUTHOR)).rejects.toBeInstanceOf(
      InvalidTransitionError,
    );
  });

  it('skips a retried job whose run already finished, so it never drafts twice', async () => {
    const { stageRunId } = await newInitiative();
    const worker = agentWorker(createStubProvider());
    await drain(worker);
    // As if the worker died after the run finished, before marking the job done.
    await harness.db.pool.query(
      `UPDATE jobs SET status = 'pending' WHERE payload->>'stageRunId' = $1`,
      [stageRunId],
    );

    expect(await drain(worker)).toEqual(['done']);

    const { rows } = await harness.db.pool.query(
      'SELECT count(*)::int AS n FROM agent_runs WHERE stage_run_id = $1',
      [stageRunId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('skips a job for an older cycle or a step that is no longer drafting', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const stub = createStubProvider();
    await withTransaction(harness.db.pool, (tx) =>
      enqueueJob(tx, {
        type: AGENT_RUN_JOB_TYPE,
        payload: { initiativeId, stageRunId, cycle: 7 },
        idempotencyKey: `old-cycle:${stageRunId}`,
      }),
    );
    // Draft once, then submit, so the cycle-1 step is done before its own job runs again.
    expect(await drain(agentWorker(stub))).toEqual(['done', 'done', 'done']);
    expect(stub.requests).toHaveLength(1);

    const run = await activeRun(harness, initiativeId, 'brief');
    const epics = run.artifacts.find((artifact) => artifact.type === 'epics');
    await harness.service.submitPackage(
      stageRunId,
      [/** @type {string} */ (epics?.latestVersionId)],
      AUTHOR,
    );
    await withTransaction(harness.db.pool, (tx) =>
      enqueueJob(tx, {
        type: AGENT_RUN_JOB_TYPE,
        payload: { initiativeId, stageRunId, cycle: 1 },
        idempotencyKey: `after-submit:${stageRunId}`,
      }),
    );
    // The skipped run, and the approval-needed notice the submission queued.
    expect(await drain(agentWorker(stub))).toEqual(['done', 'done']);
    expect(stub.requests).toHaveLength(1);
  });

  it('fails a job with an invalid payload at once, without pausing anything', async () => {
    await withTransaction(harness.db.pool, (tx) =>
      enqueueJob(tx, {
        type: AGENT_RUN_JOB_TYPE,
        payload: { stageRunId: 42 },
        idempotencyKey: 'bad-payload',
      }),
    );

    expect(await drain(agentWorker(createStubProvider()))).toEqual(['failed']);
    const { rows } = await harness.db.pool.query(
      `SELECT attempts FROM jobs WHERE idempotency_key = 'bad-payload'`,
    );
    expect(rows).toEqual([{ attempts: 1 }]);
  });
});

describe('pauseDraftingStep', () => {
  const store = () =>
    createAgentRunStore({
      pool: harness.db.pool,
      stages: harness.stages,
      contentStore: harness.contentStore,
    });

  it('does nothing for an unknown stage run or another cycle', async () => {
    const { initiativeId, stageRunId } = await newInitiative();

    expect(
      await store().pauseDraftingStep({
        stageRunId: '00000000-0000-4000-8000-000000000000',
        cycle: 1,
      }),
    ).toBe(false);
    expect(await store().pauseDraftingStep({ stageRunId, cycle: 2 })).toBe(false);
    expect(await draftingStates(initiativeId)).toEqual([[1, 'running']]);
  });
});

describe('re-drafting with answered questions', () => {
  it('sends the answers to the provider, escaped, and never an open question as answered', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    await drain(agentWorker(createStubProvider()));
    const { rows: questions } = await harness.db.pool.query(
      `SELECT q.id, q.text FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
       JOIN artifacts a ON a.id = v.artifact_id WHERE a.stage_run_id = $1
       ORDER BY q.created_at, q.id`,
      [stageRunId],
    );
    expect(questions.length).toBeGreaterThan(1);
    const [answered, ...open] = questions;
    await harness.service.answerQuestion(
      answered.id,
      { answer: 'Gauteng <first>, then the coast.' },
      withRoles(REVIEWER, ['product-owner']),
    );
    const run = await activeRun(harness, initiativeId, 'brief');
    const outputs = ['feature-hypothesis', 'user-journeys', 'nfrs', 'epics'];
    const versions = run.artifacts
      .filter((artifact) => outputs.includes(artifact.type))
      .map((artifact) => /** @type {string} */ (artifact.latestVersionId));
    const submitted = await harness.service.submitPackage(stageRunId, versions, AUTHOR);
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'request_changes', packageHash: submitted.packageHash, feedback: 'Use it.' },
      withRoles(REVIEWER, ['product-owner']),
    );
    const { provider, requests } = recordingStub();

    await drain(agentWorker(provider));

    expect(requests.length).toBeGreaterThan(0);
    const sent = JSON.stringify(requests[0].messages);
    expect(sent).toContain('<answer>Gauteng &lt;first&gt;, then the coast.</answer>');
    expect(sent).toContain('answered-by=\\"a reviewer\\"');
    expect(sent).not.toContain(REVIEWER.id);
    const answers = sent.match(/<answered-question/g) ?? [];
    expect(answers).toHaveLength(1);
    for (const question of open) {
      expect(sent).not.toContain(`<question>${question.text}</question>`);
    }
  });
});
