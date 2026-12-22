// @ts-check
// The agent runtime against PostgreSQL, with a scripted provider and a hand-written agent: no
// model is ever called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createToolRegistry, runStageAgent } from '../../src/agents/index.js';
import { verifyAuditChain } from '../../src/audit/index.js';
import {
  AgentRunError,
  InvalidTransitionError,
  NotFoundError,
  ProviderError,
} from '../../src/errors/index.js';
import { ANSWERED_BY, createAgentRunStore } from '../../src/initiatives/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  READER,
  REVIEWER,
  withRoles,
  worker,
} from '../initiatives/harness.js';
import { createScriptedProvider, toolCall } from './scripted-provider.js';
import { writeTool } from './tool-doubles.js';

/** @import { DraftQuestion, DraftResult, ModelProvider, RubricCheck, StageAgent, StageContext } from '../../src/ai/index.js' */
/** @import { AgentRuntimeDeps } from '../../src/agents/index.js' */

const OUTPUTS = ['feature-hypothesis', 'user-journeys', 'nfrs', 'epics'];
const AGENT_KEY = 'product-brief-agent';

/** @type {import('../initiatives/harness.js').Harness} */
let harness;

beforeAll(async () => {
  harness = await createHarness({
    // Allow-list a write tool on Brief, to show the runtime refuses it anyway.
    adjustStages: (stages) =>
      stages.map((stage) =>
        stage.key === 'brief' ? { ...stage, agentTools: ['update_ticket'] } : stage,
      ),
  });
});

afterAll(async () => {
  await harness.close();
});

/**
 * A synthetic draft with one artifact per Brief output.
 * @param {DraftQuestion[]} [openQuestions] Questions the agent raises.
 * @returns {DraftResult} The draft.
 */
function fullDraft(openQuestions = [{ text: 'Which regions launch first?', blocking: false }]) {
  return {
    artifacts: OUTPUTS.map((type) => ({
      type,
      title: type,
      content: `# ${type}\n\nSynthetic draft.`,
      format: 'markdown',
    })),
    openQuestions,
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  };
}

/**
 * A Brief agent double: it calls the model `calls` times, then returns `draft(context)`.
 * @param {{ calls?: number, draft?: (context: StageContext) => Promise<DraftResult>, checks?: RubricCheck[] }} [options]
 *   How many model calls to make, what to return and the self-check results.
 * @returns {{ agent: StageAgent, contexts: StageContext[] }} The agent and the contexts it got.
 */
function briefAgent({ calls = 1, draft = async () => fullDraft(), checks = [] } = {}) {
  /** @type {StageContext[]} */
  const contexts = [];
  /** @type {StageAgent} */
  const agent = {
    key: AGENT_KEY,
    version: '0.0.1-test',
    templateVersion: 'test-v1',
    async draft(context) {
      contexts.push(context);
      for (let index = 0; index < calls; index += 1) {
        await context.callModel({ messages: [{ role: 'user', content: 'draft' }], maxTokens: 50 });
      }
      return draft(context);
    },
    async selfCheck() {
      return checks;
    },
  };
  return { agent, contexts };
}

/**
 * Runtime dependencies around a provider and an agent.
 * @param {ModelProvider} provider Provider every stage resolves to.
 * @param {StageAgent} agent Brief agent.
 * @param {Partial<AgentRuntimeDeps>} [overrides] Changes.
 * @returns {AgentRuntimeDeps} Dependencies.
 */
function runtimeDeps(provider, agent, overrides = {}) {
  let tick = 0;
  return {
    store: createAgentRunStore({
      pool: harness.db.pool,
      stages: harness.stages,
      contentStore: harness.contentStore,
    }),
    stages: harness.stages,
    agents: new Map([[AGENT_KEY, agent]]),
    providers: {
      register() {},
      resolve: () => ({ provider, model: 'test-model' }),
      resolveFallback: () => ({ provider, model: 'test-model' }),
    },
    tools: createToolRegistry([writeTool('update_ticket')]),
    allowExternal: true,
    clock: () => {
      tick += 250;
      return tick;
    },
    ...overrides,
  };
}

/**
 * A provider answering every call with one text block.
 * @param {string} [id] Provider ID.
 * @returns {ReturnType<typeof createScriptedProvider>} The provider.
 */
function textProvider(id) {
  const answer = { content: [{ type: /** @type {const} */ ('text'), text: 'ok' }] };
  return createScriptedProvider(
    Array.from({ length: 10 }, () => answer),
    id === undefined ? {} : { id },
  );
}

/**
 * Create a Brief Initiative and return its active stage run.
 * @returns {Promise<{ initiativeId: string, stageRunId: string }>} Its IDs.
 */
async function newInitiative() {
  const created = await harness.service.createInitiative(
    { title: 'Synthetic loyalty', request: 'Customers want points.', notes: 'Pilot first.' },
    AUTHOR,
  );
  const run = await activeRun(harness, created.id, 'brief');
  return { initiativeId: created.id, stageRunId: run.id };
}

/**
 * The agent runs of a stage run, oldest first.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<Array<Record<string, unknown> & { input_version_ids: string[] }>>} Rows.
 */
async function agentRuns(stageRunId) {
  const { rows } = await harness.db.pool.query(
    `SELECT id, status, cycle, error_code, agent_key, agent_version, template_version, provider,
       model, input_version_ids, output_version_ids, tokens_in, tokens_out, cost_usd::float AS cost,
       duration_ms, started_at IS NOT NULL AS started, completed_at IS NOT NULL AS completed
     FROM agent_runs WHERE stage_run_id = $1 ORDER BY started_at, id`,
    [stageRunId],
  );
  return rows;
}

/**
 * Audit events of an Initiative, in order.
 * @param {string} initiativeId Initiative.
 * @returns {Promise<import('../../src/audit/index.js').StoredAuditEvent[]>} Events.
 */
function timeline(initiativeId) {
  return harness.service.getTimeline(initiativeId, READER);
}

/**
 * Versions saved by the agent in a stage run.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<{ id: string, type: string, number: number }[]>} Versions.
 */
async function agentVersions(stageRunId) {
  const { rows } = await harness.db.pool.query(
    `SELECT v.id, a.type, v.number FROM artifact_versions v JOIN artifacts a ON a.id = v.artifact_id
     WHERE a.stage_run_id = $1 AND v.created_by_type = 'agent' ORDER BY a.type, v.number`,
    [stageRunId],
  );
  return rows;
}

describe('runStageAgent: a successful run', () => {
  it('saves one agent version per output, its questions and the run, with audit events', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const provider = textProvider();
    const { agent, contexts } = briefAgent({
      calls: 2,
      checks: [
        { id: 'sections-present', description: 'All sections present', passed: true },
        {
          id: 'success-measure',
          description: 'At least one success measure',
          passed: false,
          detail: 'none given',
        },
      ],
    });

    const result = await runStageAgent(runtimeDeps(provider, agent), stageRunId);

    expect(result.status).toBe('succeeded');
    const versions = await agentVersions(stageRunId);
    expect(versions.map((version) => version.type)).toEqual([...OUTPUTS].sort());
    expect(new Set(result.outputVersionIds)).toEqual(new Set(versions.map((each) => each.id)));
    const run = await activeRun(harness, initiativeId, 'brief');
    const inputIds = run.artifacts
      .filter((artifact) => !OUTPUTS.includes(artifact.type))
      .map((artifact) => artifact.latestVersionId);
    const [row] = await agentRuns(stageRunId);
    expect(row).toMatchObject({
      id: result.agentRunId,
      status: 'succeeded',
      cycle: 1,
      error_code: null,
      agent_key: AGENT_KEY,
      agent_version: '0.0.1-test',
      template_version: 'test-v1',
      provider: 'scripted',
      model: 'test-model',
      tokens_in: 200,
      tokens_out: 40,
      cost: 0.02,
      duration_ms: 250,
      started: true,
      completed: true,
    });
    expect(new Set(row.input_version_ids)).toEqual(new Set(inputIds));
    expect(contexts[0].inputs.map((input) => input.content).sort()).toEqual([
      'Customers want points.',
      'Pilot first.',
    ]);
    expect(contexts[0]).toMatchObject({ previousDraft: [], priorFeedback: [] });
    expect(provider.requests[0].metadata).toEqual({
      initiativeId,
      stageKey: 'brief',
      agentRunId: result.agentRunId,
    });
  });

  it('records the agent as author, so its versions carry the agent identity', async () => {
    const { stageRunId } = await newInitiative();
    const { agent } = briefAgent();

    const result = await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    const version = await harness.service.getVersion(result.outputVersionIds[0], READER);
    expect(version).toMatchObject({ createdByType: 'agent', createdById: AGENT_KEY });
    expect(version.sourceVersionIds.length).toBeGreaterThan(0);
  });

  it('raises the agent questions and failed rubric checks as open questions', async () => {
    const { stageRunId } = await newInitiative();
    const { agent } = briefAgent({
      draft: async () =>
        fullDraft([
          { text: 'Which regions launch first?', blocking: true },
          { text: 'Is 99.9% enough?', blocking: false, artifactType: 'nfrs' },
        ]),
      checks: [
        { id: 'epic-count', description: 'Between 1 and 12 epics', passed: false },
        { id: 'nfr-category', description: 'NFRs are categorised', passed: true },
      ],
    });

    await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    const { rows } = await harness.db.pool.query(
      `SELECT q.text, q.blocking, a.type FROM open_questions q
       JOIN artifact_versions v ON v.id = q.version_id JOIN artifacts a ON a.id = v.artifact_id
       WHERE a.stage_run_id = $1 ORDER BY q.text`,
      [stageRunId],
    );
    expect(rows).toEqual([
      { text: 'Is 99.9% enough?', blocking: false, type: 'nfrs' },
      { text: 'Rubric: Between 1 and 12 epics', blocking: false, type: 'feature-hypothesis' },
      { text: 'Which regions launch first?', blocking: true, type: 'feature-hypothesis' },
    ]);
  });

  it('audits the run as the agent, and the chain still verifies', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const { agent } = briefAgent({
      checks: [{ id: 'epic-count', description: 'Between 1 and 12 epics', passed: false }],
    });

    const result = await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    const events = (await timeline(initiativeId)).slice(4);
    expect(events.map((event) => event.action)).toEqual([
      'agent_run.started',
      'version.saved',
      'version.saved',
      'version.saved',
      'version.saved',
      'question.added',
      'question.added',
      'agent_run.succeeded',
    ]);
    expect(
      events.every((event) => event.actorType === 'agent' && event.actorId === AGENT_KEY),
    ).toBe(true);
    expect(events.at(-1)).toMatchObject({
      entityType: 'agent_run',
      entityId: result.agentRunId,
      data: expect.objectContaining({ tokensIn: 100, tokensOut: 20, costUsd: 0.01 }),
    });
    expect(await verifyAuditChain(harness.db.pool)).toMatchObject({ ok: true });
  });

  it('gives a second run the previous draft and the reviewer feedback', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const first = await runStageAgent(runtimeDeps(textProvider(), briefAgent().agent), stageRunId);
    const submitted = await harness.service.submitPackage(
      stageRunId,
      first.outputVersionIds,
      AUTHOR,
    );
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      {
        outcome: 'request_changes',
        packageHash: submitted.packageHash,
        feedback: 'Add NFRs for availability.',
      },
      withRoles(REVIEWER, ['product-owner']),
    );
    const { agent, contexts } = briefAgent();

    await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    expect(contexts[0].priorFeedback).toEqual(['Add NFRs for availability.']);
    expect(contexts[0].previousDraft.map((draft) => draft.type).sort()).toEqual(
      [...OUTPUTS].sort(),
    );
    expect(new Set(contexts[0].previousDraft.map((draft) => draft.versionId))).toEqual(
      new Set(first.outputVersionIds),
    );
    const runs = await agentRuns(stageRunId);
    expect(runs.map((run) => [run.status, run.cycle])).toEqual([
      ['succeeded', 1],
      ['succeeded', 2],
    ]);
    expect((await agentVersions(stageRunId)).map((version) => version.number)).toEqual([
      1, 2, 1, 2, 1, 2, 1, 2,
    ]);
    expect((await activeRun(harness, initiativeId, 'brief')).state).toBe('active');
  });
});

/**
 * The open questions on a stage run's versions, oldest first.
 * @param {string} stageRunId Stage run.
 * @returns {Promise<{ id: string, text: string }[]>} Questions.
 */
async function questionsOf(stageRunId) {
  const { rows } = await harness.db.pool.query(
    `SELECT q.id, q.text FROM open_questions q JOIN artifact_versions v ON v.id = q.version_id
     JOIN artifacts a ON a.id = v.artifact_id WHERE a.stage_run_id = $1
     ORDER BY q.created_at, q.id`,
    [stageRunId],
  );
  return rows;
}

describe('runStageAgent: answered open questions', () => {
  it('gives a re-draft the answered questions, oldest first, and never an open one', async () => {
    const { stageRunId } = await newInitiative();
    const asking = briefAgent({
      draft: async () =>
        fullDraft([
          { text: 'Which regions launch first?', blocking: false },
          { text: 'Is there a points cap?', blocking: false },
        ]),
    });
    const first = await runStageAgent(runtimeDeps(textProvider(), asking.agent), stageRunId);
    const [answered, open] = await questionsOf(stageRunId);
    await harness.service.answerQuestion(
      answered.id,
      { answer: 'Gauteng first.' },
      withRoles(REVIEWER, ['product-owner']),
    );
    const submitted = await harness.service.submitPackage(
      stageRunId,
      first.outputVersionIds,
      AUTHOR,
    );
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'request_changes', packageHash: submitted.packageHash, feedback: 'Use it.' },
      withRoles(REVIEWER, ['product-owner']),
    );
    const { agent, contexts } = briefAgent();

    await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    expect(contexts[0].answeredQuestions).toEqual([
      { question: answered.text, answer: 'Gauteng first.', answeredBy: ANSWERED_BY.user },
    ]);
    expect(contexts[0].answeredQuestions.map((each) => each.question)).not.toContain(open.text);
    // People are never named or identified to the model.
    expect(JSON.stringify(contexts[0].answeredQuestions)).not.toContain(REVIEWER.id);
  });

  it('includes a question answered before the first draft', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const request = (await activeRun(harness, initiativeId, 'brief')).artifacts.find(
      (artifact) => artifact.type === 'business-request',
    );
    const asked = await harness.service.addOpenQuestion(
      /** @type {string} */ (request?.latestVersionId),
      { text: 'Who funds the pilot?', blocking: false },
      AUTHOR,
    );
    await harness.service.answerQuestion(asked.id, { answer: 'Marketing.' }, AUTHOR);
    const { agent, contexts } = briefAgent();

    await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    expect(contexts[0].answeredQuestions).toEqual([
      { question: 'Who funds the pilot?', answer: 'Marketing.', answeredBy: ANSWERED_BY.user },
    ]);
  });

  it('labels an answer from anyone but a person as the platform', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const request = (await activeRun(harness, initiativeId, 'brief')).artifacts.find(
      (artifact) => artifact.type === 'business-request',
    );
    const asked = await harness.service.addOpenQuestion(
      /** @type {string} */ (request?.latestVersionId),
      { text: 'Which channel?', blocking: false },
      AUTHOR,
    );
    await harness.service.answerQuestion(asked.id, { answer: 'App.' }, worker('bot-1', 'agent'));
    const { agent, contexts } = briefAgent();

    await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    expect(contexts[0].answeredQuestions).toEqual([
      { question: 'Which channel?', answer: 'App.', answeredBy: ANSWERED_BY.other },
    ]);
  });
});

describe('runStageAgent: re-drafts that replace earlier questions', () => {
  /**
   * An agent whose draft raises these questions and replaces its earlier ones.
   * @param {DraftQuestion[]} questions Questions.
   * @returns {ReturnType<typeof briefAgent>} The agent.
   */
  const replacing = (questions) =>
    briefAgent({ draft: async () => ({ ...fullDraft(questions), replacesQuestions: true }) });

  /**
   * Submit the first draft, ask for changes and draft again.
   * @param {string} stageRunId Stage run.
   * @param {DraftQuestion[]} first First draft's questions (none blocking).
   * @param {ReturnType<typeof briefAgent>} next Agent of the second draft.
   * @returns {Promise<void>}
   */
  async function redraft(stageRunId, first, next) {
    const drafted = await runStageAgent(
      runtimeDeps(
        textProvider(),
        briefAgent({
          draft: async () => fullDraft(first),
          checks: [{ id: 'epic-count', description: 'Between 1 and 12 epics', passed: false }],
        }).agent,
      ),
      stageRunId,
    );
    const submitted = await harness.service.submitPackage(
      stageRunId,
      drafted.outputVersionIds,
      AUTHOR,
    );
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'request_changes', packageHash: submitted.packageHash, feedback: 'Again.' },
      withRoles(REVIEWER, ['product-owner']),
    );
    await runStageAgent(runtimeDeps(textProvider(), next.agent), stageRunId);
  }

  const FEE = { text: 'Who pays the fee?', blocking: false };
  const EXPIRY = { text: 'When do links expire?', blocking: false };
  const REGION = { text: 'Which region first?', blocking: false };

  it('keeps repeats, defers detail, supersedes the rest, and audits each change', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const next = replacing([
      { text: 'Who approves refunds?', blocking: true },
      FEE,
      { ...EXPIRY, deferred: true },
      { text: 'How long are photos kept?', blocking: false, deferred: true },
    ]);

    await redraft(stageRunId, [EXPIRY, FEE, REGION], next);

    // The rubric's own finding is not something the agent is asked to repeat.
    expect(next.contexts[0].unansweredQuestions).toEqual(
      [EXPIRY, FEE, REGION].map(({ text }) => ({
        question: text,
        blocking: false,
        deferred: false,
      })),
    );
    const run = await activeRun(harness, initiativeId, 'brief');
    expect(run.questions.map(({ text, status }) => [text, status])).toEqual([
      ['Who approves refunds?', 'open'],
      [FEE.text, 'open'],
      [EXPIRY.text, 'deferred'],
      ['How long are photos kept?', 'deferred'],
    ]);
    const events = await timeline(initiativeId);
    const count = (/** @type {string} */ action) =>
      events.filter((event) => event.action === action && event.actorType === 'agent').length;
    expect(count('question.deferred')).toBe(2);
    expect(count('question.superseded')).toBe(2); // the region question and the rubric finding
    expect(await harness.service.verifyTimeline(initiativeId, READER)).toMatchObject({ ok: true });
  });

  it('lets a package through with deferred questions, which cannot be answered', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const { agent } = replacing([{ ...EXPIRY, deferred: true }]);

    const result = await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    const [deferred] = (await activeRun(harness, initiativeId, 'brief')).questions;
    await expect(
      harness.service.answerQuestion(deferred.id, { answer: 'x' }, AUTHOR),
    ).rejects.toThrow('This question is no longer open');
    await expect(
      harness.service.submitPackage(stageRunId, result.outputVersionIds, AUTHOR),
    ).resolves.toBeDefined();
  });

  it('does not ask again what a person answered while the agent was drafting', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const next = briefAgent({
      draft: async () => {
        const open = (await questionsOf(stageRunId)).find((each) => each.text === FEE.text);
        await harness.service.answerQuestion(
          /** @type {{ id: string }} */ (open).id,
          { answer: 'The buyer.' },
          AUTHOR,
        );
        return { ...fullDraft([FEE]), replacesQuestions: true };
      },
    });

    await redraft(stageRunId, [FEE], next);

    const run = await activeRun(harness, initiativeId, 'brief');
    expect(run.questions.map(({ text, status }) => [text, status])).toEqual([
      [FEE.text, 'answered'],
    ]);
  });
});

describe('runStageAgent: refusals and failures', () => {
  it('refuses to send data to an external model while the switch is off', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const provider = textProvider('anthropic');
    const { agent, contexts } = briefAgent();

    const running = runStageAgent(
      runtimeDeps(provider, agent, { allowExternal: false }),
      stageRunId,
    );

    await expect(running).rejects.toMatchObject({
      name: 'AgentRunError',
      reason: 'external_model_not_allowed',
      retryable: false,
    });
    expect(provider.requests).toHaveLength(0);
    expect(contexts).toHaveLength(0);
    const [row] = await agentRuns(stageRunId);
    expect(row).toMatchObject({
      status: 'failed',
      error_code: 'external_model_not_allowed',
      input_version_ids: [],
      tokens_in: 0,
    });
    expect(await agentVersions(stageRunId)).toEqual([]);
    expect((await timeline(initiativeId)).at(-1)?.action).toBe('agent_run.failed');
  });

  it('records a provider failure with the usage spent so far and rethrows it', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const failure = new ProviderError('Anthropic API call failed: rate_limited (HTTP 429)', {
      reason: 'rate_limited',
      retryable: true,
    });
    const provider = createScriptedProvider([
      { content: [{ type: 'text', text: 'ok' }] },
      () => {
        throw failure;
      },
    ]);

    const running = runStageAgent(
      runtimeDeps(provider, briefAgent({ calls: 2 }).agent),
      stageRunId,
    );

    await expect(running).rejects.toBe(failure);
    const [row] = await agentRuns(stageRunId);
    expect(row).toMatchObject({
      status: 'failed',
      error_code: 'provider_rate_limited',
      tokens_in: 100,
      tokens_out: 20,
      cost: 0.01,
      completed: true,
    });
    expect(row.input_version_ids).toHaveLength(2);
    expect(await agentVersions(stageRunId)).toEqual([]);
    const failed = (await timeline(initiativeId)).at(-1);
    expect(failed).toMatchObject({ action: 'agent_run.failed' });
    expect(JSON.stringify(failed?.data)).not.toContain('HTTP 429');
  });

  it('refuses a draft that does not fit the stage outputs', async () => {
    const { stageRunId } = await newInitiative();
    const partial = fullDraft();
    const { agent } = briefAgent({
      draft: async () => ({ ...partial, artifacts: partial.artifacts.slice(1) }),
    });

    const running = runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    await expect(running).rejects.toMatchObject({ reason: 'invalid_draft', retryable: false });
    expect((await agentRuns(stageRunId))[0]).toMatchObject({ error_code: 'invalid_draft' });
  });

  it.each([
    ['empty content', { content: '  ' }],
    ['an unknown format', { format: 'html' }],
  ])('refuses a draft artifact with %s', async (_label, change) => {
    const { stageRunId } = await newInitiative();
    const draft = fullDraft();
    const { agent } = briefAgent({
      draft: async () => ({
        ...draft,
        artifacts: [{ ...draft.artifacts[0], ...change }, ...draft.artifacts.slice(1)],
      }),
    });

    const running = runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    await expect(running).rejects.toMatchObject({ reason: 'invalid_draft' });
  });

  it('records an unexpected error as internal_error', async () => {
    const { stageRunId } = await newInitiative();
    const { agent } = briefAgent({
      draft: async () => {
        throw new Error('boom: synthetic content that must not be stored');
      },
    });

    await expect(runStageAgent(runtimeDeps(textProvider(), agent), stageRunId)).rejects.toThrow(
      'boom',
    );
    expect((await agentRuns(stageRunId))[0]).toMatchObject({
      status: 'failed',
      error_code: 'internal_error',
    });
  });

  it('keeps the original error when recording the failed run also fails, and logs it', async () => {
    const { stageRunId } = await newInitiative();
    const failure = new Error('boom: the original failure');
    const { agent } = briefAgent({
      draft: async () => {
        throw failure;
      },
    });
    const deps = runtimeDeps(textProvider(), agent);
    const recordError = new Error('database unavailable');
    /** @type {Array<{ details: Record<string, unknown>, message: string }>} */
    const logged = [];

    const running = runStageAgent(
      {
        ...deps,
        store: {
          ...deps.store,
          failAgentRun: async () => {
            throw recordError;
          },
        },
        logger: { error: (details, message) => logged.push({ details, message }) },
      },
      stageRunId,
    );

    await expect(running).rejects.toBe(failure);
    expect(logged).toEqual([
      {
        details: expect.objectContaining({ errorCode: 'internal_error', recordError }),
        message: 'could not record the failed agent run',
      },
    ]);
  });

  it('still rethrows the original error when recording fails and no logger is given', async () => {
    const { stageRunId } = await newInitiative();
    const failure = new Error('boom: the original failure');
    const { agent } = briefAgent({
      draft: async () => {
        throw failure;
      },
    });
    const deps = runtimeDeps(textProvider(), agent);

    const running = runStageAgent(
      {
        ...deps,
        store: {
          ...deps.store,
          failAgentRun: async () => {
            throw new Error('database unavailable');
          },
        },
      },
      stageRunId,
    );

    await expect(running).rejects.toBe(failure);
  });

  it('refuses a write tool even when the stage allow-lists it, and audits the refusal', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const tool = writeTool('update_ticket');
    const provider = createScriptedProvider([
      { content: [toolCall('update_ticket')], stopReason: 'tool_call' },
      { content: [{ type: 'text', text: 'ok' }] },
    ]);
    const deps = runtimeDeps(provider, briefAgent().agent, { tools: createToolRegistry([tool]) });

    await runStageAgent(deps, stageRunId);

    expect(tool.calls).toEqual([]);
    expect(provider.requests[0].tools).toBeUndefined();
    const refused = (await timeline(initiativeId)).filter(
      (event) => event.action === 'agent_run.tool_refused',
    );
    expect(refused).toHaveLength(1);
    expect(refused[0].data).toEqual({ tool: 'update_ticket', reason: 'write_tool' });
  });

  it('writes nothing when the stage moved on while the agent was drafting', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const { agent } = briefAgent({
      draft: async () => {
        // A person submits their own draft while the agent is still working.
        const run = await activeRun(harness, initiativeId, 'brief');
        const epics = /** @type {{ id: string }} */ (
          run.artifacts.find((artifact) => artifact.type === 'epics')
        );
        const version = await harness.service.saveVersion(epics.id, { content: '# Mine' }, AUTHOR);
        await harness.service.submitPackage(stageRunId, [version.id], AUTHOR);
        return fullDraft();
      },
    });

    const result = await runStageAgent(runtimeDeps(textProvider(), agent), stageRunId);

    expect(result).toMatchObject({ status: 'superseded', outputVersionIds: [] });
    expect(await agentVersions(stageRunId)).toEqual([]);
    expect((await agentRuns(stageRunId))[0]).toMatchObject({
      status: 'superseded',
      completed: true,
    });
    expect((await timeline(initiativeId)).at(-1)?.action).toBe('agent_run.superseded');
  });
});

describe('runStageAgent: before a run starts', () => {
  it('refuses a stage run that does not exist', async () => {
    const { agent } = briefAgent();

    await expect(
      runStageAgent(runtimeDeps(textProvider(), agent), '00000000-0000-4000-8000-000000000000'),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses a stage run whose drafting step is no longer running', async () => {
    const { stageRunId } = await newInitiative();
    const first = await runStageAgent(runtimeDeps(textProvider(), briefAgent().agent), stageRunId);
    await harness.service.submitPackage(stageRunId, first.outputVersionIds, AUTHOR);

    await expect(
      runStageAgent(runtimeDeps(textProvider(), briefAgent().agent), stageRunId),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(await agentRuns(stageRunId)).toHaveLength(1);
  });

  it('refuses a stage run that is no longer active', async () => {
    const { initiativeId, stageRunId } = await newInitiative();
    const first = await runStageAgent(runtimeDeps(textProvider(), briefAgent().agent), stageRunId);
    const submitted = await harness.service.submitPackage(
      stageRunId,
      first.outputVersionIds,
      AUTHOR,
    );
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      withRoles(REVIEWER, ['product-owner']),
    );

    await expect(
      runStageAgent(runtimeDeps(textProvider(), briefAgent().agent), stageRunId),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await harness.service.getInitiative(initiativeId, READER)).status).toBe(
      'awaiting_stage',
    );
  });

  it('refuses a stage whose agent is not registered, recording nothing', async () => {
    const { stageRunId } = await newInitiative();
    const deps = runtimeDeps(textProvider(), briefAgent().agent, { agents: new Map() });

    const running = runStageAgent(deps, stageRunId);

    await expect(running).rejects.toBeInstanceOf(AgentRunError);
    await expect(running).rejects.toMatchObject({ reason: 'agent_not_found' });
    expect(await agentRuns(stageRunId)).toEqual([]);
  });

  it('refuses to start when the step stops drafting between finding and claiming it', async () => {
    const { stageRunId } = await newInitiative();
    const deps = runtimeDeps(textProvider(), briefAgent().agent);
    const step = await deps.store.findDraftingStep(stageRunId);
    const first = await runStageAgent(deps, stageRunId);
    await harness.service.submitPackage(stageRunId, first.outputVersionIds, AUTHOR);

    await expect(
      deps.store.startAgentRun({
        step,
        agentKey: AGENT_KEY,
        agentVersion: '0.0.1-test',
        templateVersion: 'test-v1',
        provider: 'scripted',
        model: 'test-model',
      }),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
  });
});
