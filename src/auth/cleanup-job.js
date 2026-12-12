// @ts-check
import { withTransaction } from '../db/index.js';
import { enqueueJob } from '../jobs/index.js';
import { deleteExpired } from './session-store.js';

/** Job type of the periodic clean-up of expired sessions and unfinished sign-ins. */
export const AUTH_CLEANUP_JOB_TYPE = 'auth.cleanup';

/**
 * The clean-up job for the time slot `now` falls in. Every task computes the same idempotency
 * key for a slot, so however many tasks start, each slot runs once.
 * @param {Date} now Current time.
 * @param {number} intervalMs Time between runs.
 * @param {number} [slotOffset] 0 for the current slot, 1 for the next.
 * @returns {import('../jobs/index.js').JobInput} The job.
 */
export function cleanupJobFor(now, intervalMs, slotOffset = 0) {
  const slot = Math.floor(now.getTime() / intervalMs) + slotOffset;
  return {
    type: AUTH_CLEANUP_JOB_TYPE,
    payload: {},
    idempotencyKey: `${AUTH_CLEANUP_JOB_TYPE}:${intervalMs}:${slot}`,
    runAfter: slotOffset === 0 ? now : new Date(slot * intervalMs),
  };
}

/**
 * Make sure a clean-up is queued for the current slot; called at start-up. Each run queues the
 * next, so the chain keeps itself going, and a restart re-seeds it if it ever broke.
 * @param {import('pg').Pool} pool Pool.
 * @param {{ intervalMs: number, now?: () => Date }} options Interval and clock.
 * @returns {Promise<void>}
 */
export async function scheduleAuthCleanup(pool, { intervalMs, now = () => new Date() }) {
  await withTransaction(pool, (tx) => enqueueJob(tx, cleanupJobFor(now(), intervalMs), { now }));
}

/**
 * The clean-up job handler: in one transaction, queue the next slot's run and delete expired
 * sessions and sign-ins. Deleting twice is harmless, so a retry is safe.
 * @param {object} deps Dependencies.
 * @param {import('pg').Pool} deps.pool Pool.
 * @param {import('./session-store.js').SessionLifetimes} deps.lifetimes Session lifetimes.
 * @param {number} deps.intervalMs Time between runs.
 * @param {{ info: (...args: unknown[]) => void }} deps.logger Logger.
 * @param {() => Date} [deps.now] Clock.
 * @returns {import('../jobs/index.js').JobHandler} The handler.
 */
export function createAuthCleanupHandler({
  pool,
  lifetimes,
  intervalMs,
  logger,
  now = () => new Date(),
}) {
  return async (_payload, { jobId }) => {
    const deleted = await withTransaction(pool, async (tx) => {
      const at = now();
      await enqueueJob(tx, cleanupJobFor(at, intervalMs, 1), { now: () => at });
      return deleteExpired(tx, { lifetimes, now: at });
    });
    logger.info({ job: jobId, deleted }, 'expired sessions deleted');
  };
}
