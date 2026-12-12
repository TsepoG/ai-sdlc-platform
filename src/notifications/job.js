// @ts-check

/** @import { Notification, Notifier } from './contract.js' */

/** Job type of a notification waiting in the outbox. */
export const NOTIFY_JOB_TYPE = 'notify';

/**
 * The `notify` job handler: deliver the notification the job carries. A failure throws, so the
 * worker retries with backoff; the workflow that queued it has already committed.
 * @param {Notifier} notifier Where notifications go.
 * @returns {import('../jobs/index.js').JobHandler} The handler.
 */
export function createNotifyHandler(notifier) {
  return async (payload) => {
    await notifier.notify(/** @type {Notification} */ (/** @type {unknown} */ (payload)));
  };
}
