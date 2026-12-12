// @ts-check
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotAuthorisedError, NotFoundError, ValidationError } from '../../src/errors/index.js';
import { createAuthService } from '../../src/auth/index.js';
import { createAgentRunStore } from '../../src/initiatives/index.js';
import { agentStatus } from '../../src/initiatives/queries.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  draftAndSubmit,
  READER,
  REVIEWER,
  withRoles,
} from './harness.js';

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const STRANGER = withRoles({ type: 'user', id: 'u-stranger' }, ['contributor']);
const NOBODY = withRoles({ type: 'user', id: 'u-nobody' }, []);

/** @type {import('./harness.js').Harness} */
let harness;

beforeAll(async () => {
  harness = await createHarness();
});

afterAll(async () => {
  await harness.close();
});

/**
 * A new Initiative raised by the author.
 * @param {string} [title] Title.
 * @returns {Promise<string>} Its ID.
 */
async function raise(title = 'Synthetic') {
  const { id } = await harness.service.createInitiative({ title, request: 'A request.' }, AUTHOR);
  return id;
}

/**
 * The Brief's NFRs artifact of an Initiative.
 * @param {string} initiativeId Initiative ID.
 * @returns {Promise<{ runId: string, artifactId: string }>} Its active run and the artifact.
 */
async function nfrsOf(initiativeId) {
  const run = await activeRun(harness, initiativeId, 'brief');
  const artifact = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
  return { runId: run.id, artifactId: artifact.id };
}

/**
 * Pause a stage run's drafting step, as the agent runtime does after its agent failed for good.
 * @param {string} stageRunId Stage run ID.
 * @returns {Promise<boolean>} Whether it was paused.
 */
function pause(stageRunId) {
  const { db, stages, contentStore } = harness;
  return createAgentRunStore({ pool: db.pool, stages, contentStore }).pauseDraftingStep({
    stageRunId,
    cycle: 1,
  });
}

describe('listInitiatives', () => {
  it('pages Initiatives, most recently updated first, with the step under way', async () => {
    const first = await raise('First');
    const second = await raise('Second');

    const page = await harness.service.listInitiatives({ limit: 1, offset: 0 }, READER);
    const next = await harness.service.listInitiatives({ limit: 1, offset: 1 }, READER);

    expect(page.items[0]).toMatchObject({
      id: second,
      title: 'Second',
      status: 'active',
      currentStageKey: 'brief',
      currentStep: { key: 'draft-brief', type: 'work', state: 'running' },
    });
    expect(next.items[0].id).toBe(first);
    expect(page.total).toBeGreaterThanOrEqual(2);
    expect(page).toMatchObject({ limit: 1, offset: 0 });
  });

  it('reports the total on a page past the end', async () => {
    const all = await harness.service.listInitiatives({ limit: 100, offset: 0 }, READER);
    const past = await harness.service.listInitiatives({ limit: 10, offset: 10_000 }, READER);

    expect(past.items).toEqual([]);
    expect(past.total).toBe(all.total);
  });

  it('shows no step for an Initiative waiting at its gate', async () => {
    const id = await raise('Waiting');
    await draftAndSubmit(harness, id, 'brief');

    const { items } = await harness.service.listInitiatives({ limit: 100, offset: 0 }, READER);

    expect(items.find((each) => each.id === id)?.currentStep).toMatchObject({ type: 'gate' });
  });

  it('shows no step once the Initiative is cancelled', async () => {
    const id = await raise('Rejected');
    const { gateRunId, packageHash } = await draftAndSubmit(harness, id, 'brief');
    await harness.service.decide(
      /** @type {string} */ (gateRunId),
      { outcome: 'reject', packageHash },
      REVIEWER,
    );

    const { items } = await harness.service.listInitiatives({ limit: 100, offset: 0 }, READER);

    expect(items.find((each) => each.id === id)).toMatchObject({
      status: 'cancelled',
      currentStep: null,
    });
  });

  it('needs a role that may read', async () => {
    await expect(harness.service.listInitiatives({ limit: 1, offset: 0 }, NOBODY)).rejects.toThrow(
      NotAuthorisedError,
    );
  });
});

describe('getInbox', () => {
  it('shows a gate to the people with its approver role only', async () => {
    const id = await raise();
    const { gateRunId, packageHash } = await draftAndSubmit(harness, id, 'brief');

    const reviewer = await harness.service.getInbox(REVIEWER);
    const author = await harness.service.getInbox(AUTHOR);

    expect(reviewer.gates).toContainEqual(
      expect.objectContaining({
        gateRunId,
        initiativeId: id,
        stageKey: 'brief',
        approverRole: 'product-owner',
        packageHash,
      }),
    );
    expect(author.gates.map((gate) => gate.gateRunId)).not.toContain(gateRunId);
  });

  it('shows open blocking questions to the requester and to people who wrote a version', async () => {
    const id = await raise();
    const { artifactId } = await nfrsOf(id);
    const editor = withRoles({ type: 'user', id: 'u-editor' }, ['contributor']);
    const version = await harness.service.saveVersion(artifactId, { content: 'NFRs' }, editor);
    const blocking = await harness.service.addOpenQuestion(
      version.id,
      { text: 'Which markets?', blocking: true },
      REVIEWER,
    );
    const other = await harness.service.addOpenQuestion(
      version.id,
      { text: 'Nice to know.', blocking: false },
      REVIEWER,
    );

    const ids = async (/** @type {import('./harness.js').Principal} */ who) =>
      (await harness.service.getInbox(who)).questions.map((q) => q.questionId);

    expect(await ids(AUTHOR)).toContain(blocking.id);
    expect(await ids(editor)).toContain(blocking.id);
    expect(await ids(STRANGER)).not.toContain(blocking.id);
    expect(await ids(AUTHOR)).not.toContain(other.id);

    await harness.service.answerQuestion(blocking.id, { answer: 'South Africa.' }, AUTHOR);
    expect(await ids(AUTHOR)).not.toContain(blocking.id);
  });

  it('shows a paused drafting step to people who may re-run the agent', async () => {
    const id = await raise();
    const { runId } = await nfrsOf(id);
    await pause(runId);

    const paused = async (/** @type {import('./harness.js').Principal} */ who) =>
      (await harness.service.getInbox(who)).pausedSteps.map((step) => step.stageRunId);

    expect(await paused(STRANGER)).toContain(runId);
    expect(await paused(withRoles(AUTHOR, ['requester']))).not.toContain(runId);
    expect(await paused(READER)).not.toContain(runId);
  });
});

describe('version history and diff', () => {
  it('lists an artifact’s versions in order, without content', async () => {
    const { artifactId } = await nfrsOf(await raise());
    const one = await harness.service.saveVersion(artifactId, { content: 'a\n' }, AUTHOR);
    const two = await harness.service.saveVersion(
      artifactId,
      { content: 'a\nb\n', sourceVersionIds: [one.id] },
      AUTHOR,
    );

    const history = await harness.service.listVersions(artifactId, READER);

    expect(history.artifactId).toBe(artifactId);
    expect(history.versions.map((v) => [v.id, v.number])).toEqual([
      [one.id, 1],
      [two.id, 2],
    ]);
    expect(history.versions[1]).toMatchObject({
      createdByType: 'user',
      createdById: AUTHOR.id,
      contentHash: two.contentHash,
      sourceVersionIds: [one.id],
    });
    expect(history.versions[0]).not.toHaveProperty('content');
  });

  it('names authors who signed in, and says which artifact the history is of', async () => {
    const id = await raise();
    const { artifactId } = await nfrsOf(id);
    const auth = createAuthService({
      pool: harness.db.pool,
      lifetimes: { idleMs: 60_000, maxMs: 120_000 },
    });
    const { user } = await auth.signIn(
      { subject: 'dev:named', email: 'named@example.com', displayName: 'Named Person' },
      ['contributor'],
      'dev',
    );
    const named = withRoles({ type: 'user', id: user.id }, ['contributor']);
    const version = await harness.service.saveVersion(artifactId, { content: 'x' }, named);
    await harness.service.saveVersion(artifactId, { content: 'y' }, AUTHOR);

    const history = await harness.service.listVersions(artifactId, READER);
    const read = await harness.service.getVersion(version.id, READER);

    expect(history).toMatchObject({ artifactId, type: 'nfrs', initiativeId: id });
    expect(history.title).toEqual(expect.any(String));
    expect(history.versions.map((v) => v.createdByName)).toEqual(['Named Person', null]);
    expect(read.createdByName).toBe('Named Person');
  });

  it('refuses the history of an unknown artifact with 404', async () => {
    await expect(harness.service.listVersions(UNKNOWN_ID, READER)).rejects.toThrow(NotFoundError);
  });

  it('diffs two versions of the same artifact line by line', async () => {
    const { artifactId } = await nfrsOf(await raise());
    const one = await harness.service.saveVersion(
      artifactId,
      { content: '# NFRs\nFast.\nSafe.\n' },
      AUTHOR,
    );
    const two = await harness.service.saveVersion(
      artifactId,
      { content: '# NFRs\nQuick.\nSafe.\n' },
      AUTHOR,
    );

    const diff = await harness.service.diffVersions(one.id, two.id, READER);

    expect(diff).toEqual({
      artifactId,
      from: { id: one.id, number: 1 },
      to: { id: two.id, number: 2 },
      parts: [
        { change: 'same', text: '# NFRs\n' },
        { change: 'removed', text: 'Fast.\n' },
        { change: 'added', text: 'Quick.\n' },
        { change: 'same', text: 'Safe.\n' },
      ],
    });
  });

  it('refuses to compare versions of different artifacts', async () => {
    const id = await raise();
    const run = await activeRun(harness, id, 'brief');
    const [request, nfrs] = [
      run.artifacts.find((a) => a.type === 'business-request'),
      run.artifacts.find((a) => a.type === 'nfrs'),
    ];
    const version = await harness.service.saveVersion(
      /** @type {{ id: string }} */ (nfrs).id,
      { content: 'x' },
      AUTHOR,
    );

    await expect(
      harness.service.diffVersions(
        /** @type {string} */ (request?.latestVersionId),
        version.id,
        READER,
      ),
    ).rejects.toThrow('Only two versions of the same artifact can be compared');
  });

  it('refuses versions that differ too much to compare, and unknown versions', async () => {
    const { artifactId } = await nfrsOf(await raise());
    const lines = (/** @type {string} */ prefix) =>
      Array.from({ length: 3000 }, (_, n) => `${prefix}${n}\n`).join('');
    const one = await harness.service.saveVersion(artifactId, { content: lines('a') }, AUTHOR);
    const two = await harness.service.saveVersion(artifactId, { content: lines('b') }, AUTHOR);

    await expect(harness.service.diffVersions(one.id, two.id, READER)).rejects.toThrow(
      ValidationError,
    );
    await expect(harness.service.diffVersions(one.id, UNKNOWN_ID, READER)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('agent status on the Initiative', () => {
  it('is queued while the first agent run waits on the job worker', async () => {
    const view = await harness.service.getInitiative(await raise(), READER);

    expect(view.stageRuns[0].agent).toEqual({ status: 'queued', latestRun: null });
  });

  it('is paused once the drafting step is paused', async () => {
    const id = await raise();
    const { runId } = await nfrsOf(id);
    await pause(runId);

    const view = await harness.service.getInitiative(id, READER);

    expect(view.stageRuns[0].agent?.status).toBe('paused');
  });

  it('is null when the agent was never asked to draft', async () => {
    const id = await raise();
    const { runId } = await nfrsOf(id);
    await harness.db.pool.query(
      `UPDATE jobs SET status = 'done' WHERE payload->>'stageRunId' = $1`,
      [runId],
    );

    const view = await harness.service.getInitiative(id, READER);

    expect(view.stageRuns[0].agent).toBeNull();
  });
});

describe('what the web app shows on the Initiative', () => {
  it('names the requester, marks stage outputs and lists each run’s questions', async () => {
    const id = await raise();
    const { artifactId } = await nfrsOf(id);
    const version = await harness.service.saveVersion(artifactId, { content: 'NFRs' }, AUTHOR);
    const question = await harness.service.addOpenQuestion(
      version.id,
      { text: 'Which markets?', blocking: true },
      REVIEWER,
    );

    const view = await harness.service.getInitiative(id, READER);
    const run = await activeRun(harness, id, 'brief');

    expect(view.requesterId).toBe(AUTHOR.id);
    expect(run.artifacts.filter((artifact) => artifact.isOutput).map((a) => a.type)).toEqual(
      expect.arrayContaining(['feature-hypothesis', 'user-journeys', 'nfrs', 'epics']),
    );
    expect(run.artifacts.some((artifact) => !artifact.isOutput)).toBe(true);
    expect(run.questions).toEqual([
      {
        id: question.id,
        versionId: version.id,
        artifactId,
        text: 'Which markets?',
        blocking: true,
        status: 'open',
        answer: null,
      },
    ]);
  });

  it('says which actions each stage run allows the reader', async () => {
    const id = await raise();
    const requester = withRoles(AUTHOR, ['requester']);
    const other = withRoles({ type: 'user', id: 'u-other-requester' }, ['requester']);

    const allowed = async (/** @type {import('./harness.js').Principal} */ who) => {
      const view = await harness.service.getInitiative(id, who);
      return view.stageRuns.find((run) => run.stageKey === 'brief')?.allowed;
    };

    expect(await allowed(requester)).toMatchObject({
      'version.save': true,
      'package.submit': true,
      'agent.rerun': false,
      'question.answer': true,
    });
    expect(await allowed(other)).toMatchObject({ 'version.save': false, 'package.submit': false });
    expect(await allowed(STRANGER)).toMatchObject({ 'version.save': true, 'agent.rerun': true });
    expect(await allowed(READER)).toMatchObject({
      'version.save': false,
      'question.answer': false,
    });
  });

  it('says whether the reader may save a new version of the artifact', async () => {
    const id = await raise();
    const { artifactId } = await nfrsOf(id);

    const canEdit = async (/** @type {import('./harness.js').Principal} */ who) =>
      (await harness.service.listVersions(artifactId, who)).canEdit;

    expect(await canEdit(withRoles(AUTHOR, ['requester']))).toBe(true);
    expect(await canEdit(withRoles({ type: 'user', id: 'u-x' }, ['requester']))).toBe(false);
    expect(await canEdit(READER)).toBe(false);

    const { gateRunId, packageHash } = await draftAndSubmit(harness, id, 'brief');
    expect(await canEdit(STRANGER)).toBe(true);
    await harness.service.decide(
      /** @type {string} */ (gateRunId),
      { outcome: 'approve', packageHash },
      REVIEWER,
    );
    // Approved: saving reopens review, so the edit is offered with a warning.
    expect(await canEdit(STRANGER)).toBe(true);
    expect((await harness.service.listVersions(artifactId, READER)).reopensReview).toBe(true);

    await harness.service.saveVersion(artifactId, { content: '# Reopened' }, STRANGER);
    // The old attempt is no longer the latest, so it can't be edited again.
    expect(await canEdit(STRANGER)).toBe(false);
    expect((await harness.service.listVersions(artifactId, READER)).reopensReview).toBe(false);
  });

  it('lists what a principal’s roles allow anywhere, leaving out conditional entries', async () => {
    const requester = await harness.service.permissionsFor(withRoles(AUTHOR, ['requester']));
    const reader = await harness.service.permissionsFor(READER);

    expect(requester).toMatchObject({
      read: true,
      'initiative.create': true,
      'version.save': false,
    });
    expect(reader).toMatchObject({ read: true, 'initiative.create': false });
  });
});

describe('agentStatus', () => {
  const run = {
    paused: false,
    queued: false,
    status: 'succeeded',
    provider: 'stub',
    model: 'stub-model',
    tokens_in: 120,
    tokens_out: 80,
    cost_usd: '0.001200',
    error_code: null,
    created_at: new Date('2026-12-01T10:00:00Z'),
  };
  const latestRun = {
    status: 'succeeded',
    provider: 'stub',
    model: 'stub-model',
    tokensIn: 120,
    tokensOut: 80,
    costUsd: 0.0012,
    errorCode: null,
    createdAt: '2026-12-01T10:00:00.000Z',
  };

  it.each([
    ['the latest run’s status', run, 'succeeded'],
    ['paused over anything else', { ...run, paused: true, status: 'running' }, 'paused'],
    ['running over a queued retry', { ...run, queued: true, status: 'running' }, 'running'],
    [
      'queued while a retry waits after a failure',
      { ...run, queued: true, status: 'failed' },
      'queued',
    ],
  ])('reports %s', (_name, row, status) => {
    expect(agentStatus(row)).toEqual({
      status,
      latestRun: { ...latestRun, status: row.status },
    });
  });

  it('reports the latest run’s model, tokens and cost, and the failure code', () => {
    expect(agentStatus({ ...run, status: 'failed', error_code: 'PROVIDER_TIMEOUT' })).toEqual({
      status: 'failed',
      latestRun: { ...latestRun, status: 'failed', errorCode: 'PROVIDER_TIMEOUT' },
    });
  });
});
