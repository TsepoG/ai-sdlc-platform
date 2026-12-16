// @ts-check
// Workflow events queue a notify job in the same transaction, carrying labels and a link only.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAgentRunStore,
  createNotificationFailureRecorder,
} from '../../src/initiatives/index.js';
import { NOTIFY_JOB_TYPE } from '../../src/notifications/index.js';
import {
  activeRun,
  AUTHOR,
  createHarness,
  draftAndSubmit,
  READER,
  REVIEWER,
  withRoles,
} from './harness.js';

const BASE_URL = 'https://dev.example.com';
const SECRET_CONTENT = 'SYNTHETIC-SECRET-CONTENT';
const SECRET_FEEDBACK = 'SYNTHETIC-SECRET-FEEDBACK';

/** @type {import('./harness.js').Harness} */
let harness;
/** @type {string} */
let initiativeId;

afterEach(async () => {
  await harness.close();
});

/**
 * Start a harness with one synthetic Initiative on the real stages.
 * @returns {Promise<void>}
 */
async function start() {
  harness = await createHarness({ publicBaseUrl: BASE_URL, separationOfDuties: 'off' });
  ({ id: initiativeId } = await harness.service.createInitiative(
    { title: 'Synthetic: renew library cards', request: `A request. ${SECRET_CONTENT}` },
    AUTHOR,
  ));
}

/**
 * The queued notify jobs, oldest first.
 * @returns {Promise<{ key: string, max: number, payload: { initiativeId: string, notification: import('../../src/notifications/index.js').Notification } }[]>}
 *   Jobs.
 */
async function notices() {
  const { rows } = await harness.db.pool.query(
    `SELECT idempotency_key AS key, max_attempts AS max, payload FROM jobs
     WHERE type = $1 ORDER BY created_at, id`,
    [NOTIFY_JOB_TYPE],
  );
  return rows;
}

/**
 * Add a signed-in person so notices can name them.
 * @param {string} name Display name.
 * @returns {Promise<string>} Their user ID.
 */
async function person(name) {
  const id = randomUUID();
  await harness.db.pool.query(
    `INSERT INTO users (id, subject, email, display_name, created_at, last_sign_in_at)
     VALUES ($1, $2, 'synthetic@example.com', $3, now(), now())`,
    [id, `sub-${id}`, name],
  );
  return id;
}

describe('notifications queued by the workflow', () => {
  it('tells approvers a package is waiting, then reports the decision', async () => {
    await start();
    const submitted = await draftAndSubmit(harness, initiativeId, 'brief', `# ${SECRET_CONTENT}`);
    const reviewerId = await person('Synthetic Reviewer');

    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      {
        outcome: 'request_changes',
        packageHash: submitted.packageHash,
        feedback: SECRET_FEEDBACK,
      },
      withRoles({ type: 'user', id: reviewerId }, ['product-owner']),
    );

    const jobs = await notices();
    expect(jobs.map((job) => job.key)).toEqual([
      `notify:approval_needed:${submitted.gateRunId}`,
      expect.stringMatching(/^notify:decision_made:/),
    ]);
    expect(jobs.every((job) => job.max === 5)).toBe(true);
    expect(jobs.map((job) => job.payload)).toEqual([
      {
        initiativeId,
        notification: {
          kind: 'approval_needed',
          initiative: {
            key: expect.stringMatching(/^INI-\d{4}$/),
            title: 'Synthetic: renew library cards',
          },
          link: `${BASE_URL}/app/initiatives/${initiativeId}`,
          stageName: 'Brief',
          actor: AUTHOR.id,
          approverRole: 'product-owner',
        },
      },
      {
        initiativeId,
        notification: expect.objectContaining({
          kind: 'decision_made',
          actor: 'Synthetic Reviewer',
          outcome: 'request_changes',
        }),
      },
    ]);
    expect(JSON.stringify(jobs)).not.toMatch(/SYNTHETIC-SECRET/);
  });

  it('reports a reopened stage once, keyed by the new attempt', async () => {
    await start();
    const submitted = await draftAndSubmit(harness, initiativeId, 'brief');
    await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      withRoles(REVIEWER, ['product-owner']),
    );
    const { artifactId } = await harness.service.getVersion(submitted.versionId, READER);

    await harness.service.saveVersion(artifactId, { content: `# ${SECRET_CONTENT}` }, AUTHOR);

    const reopened = await activeRun(harness, initiativeId, 'brief');
    const last = (await notices()).at(-1);
    expect(last?.key).toBe(`notify:stage_reopened:${reopened.id}`);
    expect(last?.payload.notification).toMatchObject({ kind: 'stage_reopened', actor: AUTHOR.id });
    expect(JSON.stringify(last)).not.toContain(SECRET_CONTENT);
  });

  it('reports drafting paused by the platform after the agent failed for good', async () => {
    await start();
    const store = createAgentRunStore({
      pool: harness.db.pool,
      stages: harness.stages,
      contentStore: harness.contentStore,
      publicBaseUrl: BASE_URL,
    });
    const run = await activeRun(harness, initiativeId, 'brief');

    expect(await store.pauseDraftingStep({ stageRunId: run.id, cycle: 1 })).toBe(true);
    expect(await store.pauseDraftingStep({ stageRunId: run.id, cycle: 1 })).toBe(false);

    const jobs = await notices();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload.notification).toMatchObject({
      kind: 'drafting_paused',
      actor: 'the platform',
      link: `${BASE_URL}/app/initiatives/${initiativeId}`,
    });
  });

  it('links by path when no public origin is configured', async () => {
    harness = await createHarness({ separationOfDuties: 'off' });
    ({ id: initiativeId } = await harness.service.createInitiative(
      { title: 'Synthetic', request: 'A synthetic request.' },
      AUTHOR,
    ));

    await draftAndSubmit(harness, initiativeId, 'brief');

    expect((await notices())[0].payload.notification.link).toBe(`/app/initiatives/${initiativeId}`);
  });
});

describe('recording a notification that failed for good', () => {
  it('appends notification.failed to the Initiative history, with the kind only', async () => {
    await start();
    const record = createNotificationFailureRecorder({
      pool: harness.db.pool,
      stages: harness.stages,
      contentStore: harness.contentStore,
    });
    const jobId = randomUUID();

    await record({ jobId, initiativeId, kind: 'approval_needed' });

    const { rows } = await harness.db.pool.query(
      `SELECT actor_type, actor_id, entity_type, entity_id, data FROM audit_events
       WHERE action = 'notification.failed' AND initiative_id = $1`,
      [initiativeId],
    );
    expect(rows).toEqual([
      {
        actor_type: 'system',
        actor_id: 'notifier',
        entity_type: 'job',
        entity_id: jobId,
        data: { kind: 'approval_needed' },
      },
    ]);
  });
});
