// @ts-check
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotAuthorisedError, NotFoundError } from '../../src/errors/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  draftAndSubmit,
  REVIEWER,
  withRoles,
} from './harness.js';

/** @typedef {import('./harness.js').Principal} Principal */

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** @type {import('./harness.js').Harness} */
let harness;
/** @type {{ initiativeId: string, runId: string, artifactId: string, versionId: string, questionId: string }} */
let target;

beforeAll(async () => {
  harness = await createHarness({
    // requirements-analysis is off in the MVP; turned on here to show the requester's Brief-only rights.
    adjustStages: (stages) =>
      stages.map((stage) =>
        stage.key === 'requirements-analysis' ? { ...stage, enabled: true } : stage,
      ),
  });
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  const { id: initiativeId } = await harness.service.createInitiative(
    { title: 'Synthetic', request: 'A request.' },
    AUTHOR,
  );
  const run = await activeRun(harness, initiativeId, 'brief');
  const artifact = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
  const version = await harness.service.saveVersion(artifact.id, { content: 'NFRs' }, AUTHOR);
  const question = await harness.service.addOpenQuestion(
    version.id,
    { text: 'Which markets?', blocking: false },
    AUTHOR,
  );
  // The agent run queued at creation has finished, so asking for another is a fair test.
  await harness.db.pool.query(`UPDATE jobs SET status = 'done' WHERE payload->>'stageRunId' = $1`, [
    run.id,
  ]);
  target = {
    initiativeId,
    runId: run.id,
    artifactId: artifact.id,
    versionId: version.id,
    questionId: question.id,
  };
});

/** Each matrix action, run through the service against the fresh Initiative. */
const ACTIONS = {
  read: (/** @type {Principal} */ p) => harness.service.getInitiative(target.initiativeId, p),
  'initiative.create': (/** @type {Principal} */ p) =>
    harness.service.createInitiative({ title: 'Another', request: 'More.' }, p),
  'version.save': (/** @type {Principal} */ p) =>
    harness.service.saveVersion(target.artifactId, { content: 'Edited' }, p),
  'package.submit': (/** @type {Principal} */ p) =>
    harness.service.submitPackage(target.runId, [target.versionId], p),
  'agent.rerun': (/** @type {Principal} */ p) => harness.service.requestAgentRun(target.runId, p),
  'question.answer': (/** @type {Principal} */ p) =>
    harness.service.answerQuestion(target.questionId, { answer: 'South Africa.' }, p),
  'question.raise': (/** @type {Principal} */ p) =>
    harness.service.addOpenQuestion(target.versionId, { text: 'Why?', blocking: false }, p),
  'comment.add': (/** @type {Principal} */ p) =>
    harness.service.addComment(target.versionId, { body: 'Looks fine.' }, p),
};

/** @typedef {keyof typeof ACTIONS} Action */

/**
 * Who may do what on the Brief of an Initiative `u-author` raised (config/permissions.yaml).
 * @type {Array<[string, Principal, Action[]]>}
 */
const EXPECTED = [
  [
    'a requester on their own Initiative',
    withRoles(AUTHOR, ['requester']),
    [
      'read',
      'initiative.create',
      'version.save',
      'package.submit',
      'question.answer',
      'question.raise',
      'comment.add',
    ],
  ],
  [
    "a requester on someone else's Initiative",
    withRoles({ type: 'user', id: 'u-other' }, ['requester']),
    ['read', 'initiative.create', 'question.answer', 'question.raise', 'comment.add'],
  ],
  [
    'a contributor',
    withRoles({ type: 'user', id: 'u-contributor' }, ['contributor']),
    [
      'read',
      'version.save',
      'package.submit',
      'agent.rerun',
      'question.answer',
      'question.raise',
      'comment.add',
    ],
  ],
  [
    'a product owner',
    withRoles({ type: 'user', id: 'u-po' }, ['product-owner']),
    /** @type {Action[]} */ (Object.keys(ACTIONS)),
  ],
  ['an auditor', withRoles({ type: 'user', id: 'u-auditor' }, ['auditor']), ['read']],
  ['a platform admin', withRoles({ type: 'user', id: 'u-admin' }, ['platform-admin']), ['read']],
  ['someone with no role', withRoles({ type: 'user', id: 'u-none' }, []), []],
];

const CASES = EXPECTED.flatMap(([who, principal, allowed]) =>
  /** @type {Action[]} */ (Object.keys(ACTIONS)).map(
    (action) =>
      /** @type {[string, string, Principal, Action, boolean]} */ ([
        who,
        action,
        principal,
        action,
        allowed.includes(action),
      ]),
  ),
);

describe('the permission matrix in the workflow service', () => {
  it.each(CASES.filter((each) => each[4]))('lets %s %s', async (_who, _name, principal, action) => {
    await expect(ACTIONS[action](principal)).resolves.toBeDefined();
  });

  it.each(CASES.filter((each) => !each[4]))(
    'refuses %s %s with 403, writing nothing',
    async (_who, _name, principal, action) => {
      const before = await harness.count('audit_events');

      await expect(ACTIONS[action](principal)).rejects.toThrow(NotAuthorisedError);
      expect(await harness.count('audit_events')).toBe(before);
    },
  );

  it('keeps a requester to the Brief: they may not edit their Initiative at the next stage', async () => {
    const submitted = await draftAndSubmit(harness, target.initiativeId, 'brief');
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      REVIEWER,
    );
    const run = await activeRun(harness, target.initiativeId, 'requirements-analysis');
    const artifactId = run.artifacts[0].id;
    const save = (/** @type {Principal} */ p) =>
      harness.service.saveVersion(artifactId, { content: 'Requirements' }, p);

    await expect(save(withRoles(AUTHOR, ['requester']))).rejects.toThrow(NotAuthorisedError);
    await expect(save(withRoles(AUTHOR, ['contributor']))).resolves.toBeDefined();
  });

  it('reports an unknown target as not found to someone the matrix allows anyway', async () => {
    await expect(
      harness.service.saveVersion(UNKNOWN_ID, { content: 'x' }, withRoles(AUTHOR, ['contributor'])),
    ).rejects.toThrow(NotFoundError);
    await expect(
      harness.service.saveVersion(UNKNOWN_ID, { content: 'x' }, withRoles(AUTHOR, ['requester'])),
    ).rejects.toThrow(NotAuthorisedError);
  });

  it('records who acted without their roles', async () => {
    await ACTIONS['comment.add'](withRoles(AUTHOR, ['requester']));
    const { rows } = await harness.db.pool.query(
      `SELECT actor_type, actor_id, data FROM audit_events WHERE action = 'comment.added'`,
    );

    expect(rows.at(-1)).toMatchObject({ actor_type: 'user', actor_id: AUTHOR.id });
    expect(JSON.stringify(rows.at(-1).data)).not.toContain('requester');
  });
});
