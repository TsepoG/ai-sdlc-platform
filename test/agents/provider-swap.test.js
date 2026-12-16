// @ts-check
// MVP acceptance criterion 7: swapping the Claude adapter for another provider needs only a
// configuration change. The same code drafts the Brief through two routing files that differ
// only in the Brief stage's route; the recorded run names whichever provider the file chose.
// The second provider is a local double registered under its own ID: no model is called.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BRIEF_AGENT_KEY,
  createBriefAgent,
  loadBriefTemplate,
} from '../../src/agents/brief/index.js';
import { createToolRegistry, runStageAgent } from '../../src/agents/index.js';
import { createProviderRegistry, createStubProvider, parseRouting } from '../../src/ai/index.js';
import { createAgentRunStore } from '../../src/initiatives/index.js';
import { activeRun, AUTHOR, createHarness } from '../initiatives/harness.js';

const CONFIG = join(import.meta.dirname, '../../config');
const REAL_ROUTING = await readFile(join(CONFIG, 'routing.yaml'), 'utf8');
const BRIEF_ROUTE = /^ {2}brief: .*$/m;
const template = await loadBriefTemplate(join(CONFIG, 'templates'));

/** @type {import('../initiatives/harness.js').Harness} */
let harness;

beforeAll(async () => {
  harness = await createHarness();
});

afterAll(async () => {
  await harness.close();
});

/**
 * The real routing file with only the Brief stage's route replaced.
 * @param {string} route The new route, in YAML flow style.
 * @returns {string} Routing YAML.
 */
function routingWith(route) {
  expect(REAL_ROUTING).toMatch(BRIEF_ROUTE);
  return REAL_ROUTING.replace(BRIEF_ROUTE, `  brief: ${route}`);
}

/**
 * Draft one Brief with the given routing: the stub and a second provider are both registered,
 * exactly as the app registers its providers; only the routing text decides which one drafts.
 * @param {string} routingText Routing YAML.
 * @returns {Promise<{ provider: string, model: string, calls: Record<string, number> }>} What the
 *   run recorded, and how many calls each provider got.
 */
async function draftWith(routingText) {
  const providers = createProviderRegistry(
    parseRouting(routingText, { BRIEF_MODEL: 'unused-model' }),
    { allowExternal: true },
  );
  const stub = createStubProvider();
  const other = createStubProvider({ id: 'other-vendor' });
  providers.register(stub);
  providers.register(other);
  const { id } = await harness.service.createInitiative(
    { title: 'Synthetic swap', request: 'A synthetic request.' },
    AUTHOR,
  );
  const stageRunId = (await activeRun(harness, id, 'brief')).id;

  const result = await runStageAgent(
    {
      store: createAgentRunStore({
        pool: harness.db.pool,
        stages: harness.stages,
        contentStore: harness.contentStore,
      }),
      stages: harness.stages,
      agents: new Map([[BRIEF_AGENT_KEY, createBriefAgent(template)]]),
      providers,
      tools: createToolRegistry(),
      allowExternal: true,
    },
    stageRunId,
  );

  expect(result.status).toBe('succeeded');
  const { rows } = await harness.db.pool.query(
    'SELECT provider, model FROM agent_runs WHERE id = $1',
    [result.agentRunId],
  );
  return {
    ...rows[0],
    calls: { stub: stub.requests.length, other: other.requests.length },
  };
}

describe('MVP criterion 7: swapping the model provider is configuration only', () => {
  it('drafts with the stub or another provider, chosen only by config/routing.yaml', async () => {
    const onStub = await draftWith(routingWith('{ provider: stub, model: stub-model }'));
    const onOther = await draftWith(
      routingWith('{ provider: other-vendor, model: other-model, template: brief/v2 }'),
    );

    expect(onStub).toEqual({ provider: 'stub', model: 'stub-model', calls: { stub: 1, other: 0 } });
    expect(onOther).toEqual({
      provider: 'other-vendor',
      model: 'other-model',
      calls: { stub: 0, other: 1 },
    });
  });
});
