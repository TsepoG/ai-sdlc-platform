// @ts-check
// An offline, scripted trial of several re-drafts: a model that keeps finding narrower questions,
// as in the MVP trial, must still end with a Brief that is ready. It proves the platform's rules,
// not a real model's judgement.
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  BRIEF_AGENT_KEY,
  createBriefAgent,
  loadBriefTemplate,
} from '../../../src/agents/brief/index.js';
import { createToolRegistry, runStageAgent } from '../../../src/agents/index.js';
import { createStubProvider } from '../../../src/ai/index.js';
import { createAgentRunStore } from '../../../src/initiatives/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  READER,
  REVIEWER,
  withRoles,
} from '../../initiatives/harness.js';
import { syntheticBrief } from './synthetic-brief.js';

/** @import { BriefOutputV3 } from '../../../src/agents/brief/schema.js' */

/** @type {import('../../initiatives/harness.js').Harness} */
let harness;

beforeAll(async () => {
  harness = await createHarness();
});

afterAll(async () => {
  await harness.close();
});

const SCOPE = 'Is it for one shop or all shops?';
const MINOR = ['A?', 'B?', 'C?', 'D?', 'E?', 'F?', 'G?'];

/**
 * A Brief with these questions, claiming to be ready as an over-keen model might.
 * @param {string[]} blocking Blocking questions.
 * @param {string[]} minor Other open questions.
 * @param {string[]} detail Questions for requirements analysis.
 * @returns {BriefOutputV3} The Brief.
 */
function asking(blocking, minor, detail) {
  return {
    ...syntheticBrief(),
    openQuestions: [
      ...minor.map((text) => ({ text, blocking: false })),
      ...blocking.map((text) => ({ text, blocking: true })),
    ],
    forRequirementsAnalysis: detail,
  };
}

/** What the model returns, draft by draft. */
const SCRIPT = [
  asking([SCOPE], MINOR, ['When do links expire?']),
  asking([], ['A?', 'B?'], ['C?', 'When do links expire?', 'How long are photos kept?']),
  asking([], [], ['When do links expire?', 'What if a booking moves twice?']),
];

it('converges: open questions run out while detail moves to requirements analysis', async () => {
  let drafts = 0;
  const stub = createStubProvider({ reply: () => SCRIPT[drafts++] });
  const template = await loadBriefTemplate(
    join(import.meta.dirname, '../../../config/templates'),
    'brief/v3',
  );
  const route = { provider: stub, model: 'stub-model' };
  const deps = {
    store: createAgentRunStore({
      pool: harness.db.pool,
      stages: harness.stages,
      contentStore: harness.contentStore,
    }),
    stages: harness.stages,
    agents: new Map([[BRIEF_AGENT_KEY, createBriefAgent(template)]]),
    providers: { register() {}, resolve: () => route, resolveFallback: () => route },
    tools: createToolRegistry(),
    allowExternal: false,
  };
  const productOwner = withRoles(REVIEWER, ['product-owner']);
  const { id } = await harness.service.createInitiative(
    { title: 'Synthetic repairs', request: 'Customers want to book repairs.' },
    AUTHOR,
  );
  const stageRunId = (await activeRun(harness, id, 'brief')).id;
  /** @type {(status: string) => Promise<string[]>} */
  const listed = async (status) =>
    (await activeRun(harness, id, 'brief')).questions
      .filter((question) => question.status === status)
      .map((question) => question.text);
  const requestChanges = async (/** @type {string[]} */ versionIds) => {
    const submitted = await harness.service.submitPackage(stageRunId, versionIds, AUTHOR);
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'request_changes', packageHash: submitted.packageHash, feedback: 'Again.' },
      productOwner,
    );
  };

  const first = await runStageAgent(deps, stageRunId);
  expect(await listed('open')).toEqual([SCOPE, 'A?', 'B?', 'C?', 'D?', 'E?']);
  expect(await listed('deferred')).toEqual(['F?', 'G?', 'When do links expire?']);
  await expect(
    harness.service.submitPackage(stageRunId, first.outputVersionIds, AUTHOR),
  ).rejects.toThrow(/blocking/);
  const scope = (await activeRun(harness, id, 'brief')).questions[0];
  await harness.service.answerQuestion(scope.id, { answer: 'All shops.' }, productOwner);

  await requestChanges(first.outputVersionIds);
  const second = await runStageAgent(deps, stageRunId);
  expect(JSON.stringify(stub.requests[1].messages)).toContain('>When do links expire?</unanswered');
  expect(await listed('open')).toEqual(['A?', 'B?']);
  expect(await listed('deferred')).toEqual([
    'C?',
    'When do links expire?',
    'How long are photos kept?',
  ]);

  await requestChanges(second.outputVersionIds);
  const third = await runStageAgent(deps, stageRunId);
  expect(await listed('open')).toEqual([]);
  expect(await listed('answered')).toEqual([SCOPE]);
  expect(await listed('deferred')).toEqual([
    'When do links expire?',
    'What if a booking moves twice?',
  ]);
  const hypothesis = await harness.service.getVersion(third.outputVersionIds[0], READER);
  expect(hypothesis.content).toContain(
    '## For requirements analysis\n\n- When do links expire?\n- What if a booking moves twice?\n',
  );
  await expect(
    harness.service.submitPackage(stageRunId, third.outputVersionIds, AUTHOR),
  ).resolves.toBeDefined();
  expect(await harness.service.verifyTimeline(id, READER)).toMatchObject({ ok: true });
});
