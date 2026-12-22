// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BRIEF_AGENT_KEY,
  BRIEF_MAX_TOKENS,
  createBriefAgent,
  loadBriefTemplate,
} from '../../../src/agents/brief/index.js';
import { createToolRegistry, runStageAgent } from '../../../src/agents/index.js';
import {
  createProviderRegistry,
  createStubProvider,
  parseRouting,
  STUB_PLACEHOLDER_TEXT,
} from '../../../src/ai/index.js';
import { createAnthropicProvider } from '../../../src/ai-adapters/anthropic/index.js';
import { createAgentRunStore } from '../../../src/initiatives/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  READER,
  REVIEWER,
  withRoles,
} from '../../initiatives/harness.js';
import { createFakeClient } from '../../ai-adapters/anthropic/fake-client.js';
import { syntheticBrief, syntheticBriefV2 } from './synthetic-brief.js';

/** @import { CompletionResult, ModelCall, StageContext } from '../../../src/ai/index.js' */

const CONFIG = join(import.meta.dirname, '../../../config');
const template = await loadBriefTemplate(join(CONFIG, 'templates'));
const routingText = await readFile(join(CONFIG, 'routing.yaml'), 'utf8');

/**
 * A context whose model answers with `value` as structured output.
 * @param {unknown} value The json value the model returns.
 * @returns {{ context: StageContext, calls: ModelCall[] }} Context and the calls it saw.
 */
function contextReturning(value) {
  /** @type {ModelCall[]} */
  const calls = [];
  /** @type {StageContext} */
  const context = {
    initiativeId: 'init-1',
    stageKey: 'brief',
    flags: {},
    inputs: [{ type: 'business-request', versionId: 'v1', contentHash: 'h', content: 'Points.' }],
    templateVersion: template.version,
    priorFeedback: [],
    previousDraft: [],
    answeredQuestions: [],
    unansweredQuestions: [],
    async callModel(call) {
      calls.push(call);
      /** @type {CompletionResult} */
      const result = {
        content:
          value === undefined ? [{ type: 'text', text: 'no json' }] : [{ type: 'json', value }],
        stopReason: 'end',
        usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
        provider: 'scripted',
        model: 'm',
      };
      return result;
    },
  };
  return { context, calls };
}

describe('createBriefAgent', () => {
  const agent = createBriefAgent(template);

  it('identifies itself with the agent key the Brief stage names and the template version', async () => {
    const stage = await readFile(join(CONFIG, 'stages/01-brief.yaml'), 'utf8');

    expect(stage).toContain(`agent: ${agent.key}`);
    expect(agent).toMatchObject({ key: BRIEF_AGENT_KEY, templateVersion: 'brief/v3' });
    expect(agent.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('makes one structured call with the template prompt and schema', async () => {
    const { context, calls } = contextReturning(syntheticBrief());

    await agent.draft(context);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      system: template.system,
      outputSchema: template.outputSchema,
      maxTokens: BRIEF_MAX_TOKENS,
    });
    expect(calls[0].messages[0].content).toContain('Points.');
  });

  it('renders the four outputs and passes the open questions on, trimmed and without blanks', async () => {
    const brief = syntheticBrief();
    brief.openQuestions = [
      { text: '  Which stores pilot first? ', blocking: true },
      { text: '   ', blocking: false },
    ];
    const { context } = contextReturning(brief);

    const draft = await agent.draft(context);

    expect(draft.artifacts.map((artifact) => artifact.type)).toEqual([
      'feature-hypothesis',
      'user-journeys',
      'nfrs',
      'epics',
    ]);
    expect(draft.openQuestions).toEqual([
      { text: 'Which stores pilot first?', blocking: true },
      { text: 'How long does the reminder stay on screen?', blocking: false, deferred: true },
    ]);
    expect(draft.replacesQuestions).toBe(true);
    expect(draft.usage).toEqual({ inputTokens: 10, outputTokens: 5, costUsd: 0.001 });
  });

  it('leaves the questions of an older template alone', async () => {
    const older = createBriefAgent(await loadBriefTemplate(join(CONFIG, 'templates'), 'brief/v2'));
    const openQuestions = Array.from({ length: 7 }, (_, i) => ({ text: `Q${i}`, blocking: false }));
    const { context } = contextReturning({ ...syntheticBriefV2(), openQuestions });

    const draft = await older.draft(context);

    expect(draft.openQuestions).toEqual(openQuestions);
    expect(draft.replacesQuestions).toBe(false);
  });

  it.each([
    ['no structured output', undefined],
    ['the wrong shape', { featureHypothesis: 'x' }],
  ])('refuses %s, as a retryable invalid draft', async (_label, value) => {
    const { context } = contextReturning(value);

    await expect(agent.draft(context)).rejects.toMatchObject({
      name: 'AgentRunError',
      reason: 'invalid_draft',
      retryable: true,
    });
  });

  it('self-checks the Brief it drafted against the rubric', async () => {
    const brief = syntheticBrief();
    brief.epics = [];
    const { context } = contextReturning(brief);
    const draft = await agent.draft(context);

    const checks = await agent.selfCheck(draft, context);

    expect(checks.map((check) => check.id)).toEqual(template.rubric.map((item) => item.id));
    expect(checks.filter((check) => !check.passed).map((check) => check.id)).toEqual([
      'sections-present',
      'epic-count',
    ]);
  });

  it('refuses to self-check a draft it did not make', async () => {
    const { context } = contextReturning(syntheticBrief());
    const draft = await agent.draft(context);

    await expect(agent.selfCheck({ ...draft }, context)).rejects.toThrow(/did not make/);
  });
});

describe('the Brief agent end to end, with external models switched off', () => {
  /** @type {import('../../initiatives/harness.js').Harness} */
  let harness;

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  /**
   * Runtime with the real routing and switch off: Brief routes to Anthropic, but resolves to the
   * stub. The Anthropic provider is registered with a fake client that must never be called.
   * @returns {{ deps: import('../../../src/agents/index.js').AgentRuntimeDeps, anthropicCalls: () => number, stub: ReturnType<typeof createStubProvider> }}
   *   Dependencies and what each provider saw.
   */
  function offlineRuntime() {
    const routing = parseRouting(routingText, { BRIEF_MODEL: 'claude-sonnet-5-5' });
    const providers = createProviderRegistry(routing, { allowExternal: false });
    const stub = createStubProvider();
    const fake = createFakeClient(() => {
      throw new Error('The Anthropic client must not be called');
    });
    providers.register(stub);
    providers.register(
      createAnthropicProvider({
        models: {
          anthropic: {
            'claude-sonnet-5-5': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, maxContextTokens: 1 },
          },
        },
        client: fake,
      }),
    );
    return {
      deps: {
        store: createAgentRunStore({
          pool: harness.db.pool,
          stages: harness.stages,
          contentStore: harness.contentStore,
        }),
        stages: harness.stages,
        agents: new Map([[BRIEF_AGENT_KEY, createBriefAgent(template)]]),
        providers,
        tools: createToolRegistry(),
        allowExternal: false,
      },
      anthropicCalls: () => fake.requests.length,
      stub,
    };
  }

  it('drafts all four outputs with the stub, then re-drafts with the reviewer feedback', async () => {
    const { deps, anthropicCalls, stub } = offlineRuntime();
    const created = await harness.service.createInitiative(
      { title: 'Synthetic points', request: 'Customers want points.', notes: 'Pilot first.' },
      AUTHOR,
    );
    const stageRunId = (await activeRun(harness, created.id, 'brief')).id;

    const first = await runStageAgent(deps, stageRunId);

    expect(first.status).toBe('succeeded');
    expect(first.outputVersionIds).toHaveLength(4);
    expect(anthropicCalls()).toBe(0);
    expect(stub.requests).toHaveLength(1);
    const version = await harness.service.getVersion(first.outputVersionIds[3], READER);
    expect(version.content).toContain(`## 1. ${STUB_PLACEHOLDER_TEXT}`);
    expect(version.createdById).toBe(BRIEF_AGENT_KEY);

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
        feedback: 'Add availability NFRs.',
      },
      withRoles(REVIEWER, ['product-owner']),
    );
    const second = await runStageAgent(deps, stageRunId);

    expect(second.status).toBe('succeeded');
    const message = /** @type {string} */ (stub.requests[1].messages[0].content);
    expect(message).toContain('<feedback>\nAdd availability NFRs.\n</feedback>');
    expect(message).toContain('<document role="previous-draft" type="epics">');
    const { rows } = await harness.db.pool.query(
      'SELECT template_version, provider, status FROM agent_runs WHERE stage_run_id = $1',
      [stageRunId],
    );
    expect(rows).toEqual([
      { template_version: 'brief/v3', provider: 'stub', status: 'succeeded' },
      { template_version: 'brief/v3', provider: 'stub', status: 'succeeded' },
    ]);
  });
});
