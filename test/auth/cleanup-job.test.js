// @ts-check
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUTH_CLEANUP_JOB_TYPE,
  cleanupJobFor,
  createAuthCleanupHandler,
  hashToken,
  scheduleAuthCleanup,
} from '../../src/auth/index.js';
import { createJobWorker } from '../../src/jobs/index.js';
import { createTestDatabase } from '../db/test-database.js';

const HOUR = 3_600_000;
const LIFETIMES = { idleMs: 2 * HOUR, maxMs: 12 * HOUR };
const NOW = new Date('2026-12-12T08:30:00Z');
const SILENT = { info: () => {}, warn: () => {}, error: () => {} };

/** @type {import('../db/test-database.js').TestDatabase} */
let db;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.close();
});

/**
 * Clean-up jobs, oldest first.
 * @returns {Promise<Record<string, unknown>[]>} Rows.
 */
async function cleanupJobs() {
  const { rows } = await db.pool.query(
    'SELECT idempotency_key, run_after, status FROM jobs WHERE type = $1 ORDER BY run_after',
    [AUTH_CLEANUP_JOB_TYPE],
  );
  return rows;
}

describe('cleanupJobFor', () => {
  it('keys the job by its hourly slot and runs the current slot now', () => {
    const job = cleanupJobFor(NOW, HOUR);

    expect(job).toMatchObject({ type: AUTH_CLEANUP_JOB_TYPE, runAfter: NOW });
    expect(job.idempotencyKey).toBe(`auth.cleanup:${HOUR}:${Math.floor(NOW.getTime() / HOUR)}`);
  });

  it('runs the next slot at its start', () => {
    expect(cleanupJobFor(NOW, HOUR, 1).runAfter).toEqual(new Date('2026-12-12T09:00:00Z'));
  });
});

describe('auth clean-up job', () => {
  it('queues one run per slot however many tasks start', async () => {
    await scheduleAuthCleanup(db.pool, { intervalMs: HOUR, now: () => NOW });
    await scheduleAuthCleanup(db.pool, { intervalMs: HOUR, now: () => NOW });

    expect(await cleanupJobs()).toHaveLength(1);
  });

  it('deletes expired sessions and sign-ins on the worker, then queues the next run', async () => {
    const { rows } = await db.pool.query(
      `INSERT INTO users (subject, email, display_name, created_at, last_sign_in_at)
       VALUES ('s', 'a@example.com', 'A', $1, $1) RETURNING id`,
      [NOW],
    );
    await db.pool.query(
      `INSERT INTO sessions (token_hash, user_id, roles, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, '{}', $3, $3, $4), ($5, $2, '{}', $6, $6, $7)`,
      [
        hashToken('expired'),
        rows[0].id,
        new Date(NOW.getTime() - 13 * HOUR),
        new Date(NOW.getTime() - HOUR),
        hashToken('live'),
        NOW,
        new Date(NOW.getTime() + HOUR),
      ],
    );
    await db.pool.query(
      `INSERT INTO auth_requests (token_hash, state, nonce, code_verifier, return_to, expires_at)
       VALUES ($1, 's', 'n', 'v', '/', $2)`,
      [hashToken('stale'), new Date(NOW.getTime() - 1)],
    );
    const handler = createAuthCleanupHandler({
      pool: db.pool,
      lifetimes: LIFETIMES,
      intervalMs: HOUR,
      logger: SILENT,
      now: () => NOW,
    });
    const worker = createJobWorker({
      pool: db.pool,
      handlers: { [AUTH_CLEANUP_JOB_TYPE]: handler },
      settings: {
        enabled: true,
        pollIntervalMs: 5,
        backoffBaseMs: 5,
        maxAttempts: 3,
        leaseMs: HOUR,
      },
      logger: SILENT,
      now: () => NOW,
    });

    expect(await worker.runOnce()).toBe('done');

    const tokens = (await db.pool.query('SELECT token_hash FROM sessions')).rows;
    expect(tokens).toEqual([{ token_hash: hashToken('live') }]);
    expect((await db.pool.query('SELECT * FROM auth_requests')).rows).toEqual([]);
    const jobs = await cleanupJobs();
    expect(jobs.map((job) => job.status)).toEqual(['done', 'pending']);
    expect(jobs[1].run_after).toEqual(new Date('2026-12-12T09:00:00Z'));
  });
});
