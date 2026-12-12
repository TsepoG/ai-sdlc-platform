// @ts-check

/** @import { Notification, Notifier } from './contract.js' */

/** Job type of a notification waiting in the outbox. */
export const NOTIFY_JOB_TYPE = 'notify';

/**
 * @typedef {object} NotifyJobPayload
 * @property {string} initiativeId Initiative the notification is about (the worker audits jobs
 *   against it).
 * @property {Notification} notification What to deliver.
 */

/**
 * @typedef {object} NotificationFailure
 * @property {string} jobId The notify job.
 * @property {string} initiativeId Initiative it was about.
 * @property {string} kind What it was about.
 */

/**
 * @typedef {object} NotifyHandlerOptions
 * @property {{ error: (...args: unknown[]) => void }} logger Logger.
 * @property {(failure: NotificationFailure) => Promise<void>} recordFailure Record a notice that
 *   failed for good (an audit event).
 */

/**
 * The `notify` job handler: deliver the notification the job carries. A failure throws, so the
 * worker retries with backoff; the workflow that queued it has already committed. Once the job
 * fails for good, the failure is logged as an error and recorded.
 * @param {Notifier} notifier Where notifications go.
 * @param {NotifyHandlerOptions} options Logger and failure recorder.
 * @returns {import('../jobs/index.js').JobHandlerWithFailure} The handler.
 */
export function createNotifyHandler(notifier, { logger, recordFailure }) {
  return {
    async run(payload) {
      await notifier.notify(
        /** @type {NotifyJobPayload} */ (/** @type {unknown} */ (payload)).notification,
      );
    },
    async onFailed(payload, { jobId }) {
      const { initiativeId, notification } = /** @type {NotifyJobPayload} */ (
        /** @type {unknown} */ (payload)
      );
      logger.error(
        { jobId, initiativeId, kind: notification.kind, notifier: notifier.id },
        'notification failed for good',
      );
      await recordFailure({ jobId, initiativeId, kind: notification.kind });
    },
  };
}
