// @ts-check
// The vendor-neutral notification contract (core-design section 8: MS Teams alerts in the MVP).
// The workflow describes what happened; a notifier decides how to deliver it. Only
// `src/integrations/<channel>/` knows a channel's format.

/** What a notification is about. */
export const NOTIFICATION_KINDS = /** @type {const} */ ([
  'approval_needed',
  'draft_ready',
  'drafting_paused',
  'decision_made',
  'stage_reopened',
]);

/** @typedef {typeof NOTIFICATION_KINDS[number]} NotificationKind */

/**
 * @typedef {object} Notification
 * A notification carries only labels and a link: never artifact content, notes or feedback.
 * @property {NotificationKind} kind What happened.
 * @property {{ key: string, title: string }} initiative The Initiative, by key and title.
 * @property {string} link The Initiative's page in the web app.
 * @property {string} stageName The stage it happened in.
 * @property {string} actor Who acted: a person's name, "agent" or "the platform".
 * @property {'approve' | 'request_changes' | 'reject'} [outcome] The decision, for `decision_made`.
 * @property {string} [approverRole] Who must decide, for `approval_needed`.
 */

/**
 * @typedef {object} Notifier
 * @property {string} id Channel, e.g. `log` or `teams`.
 * @property {(notification: Notification) => Promise<void>} notify Deliver one notification.
 *   Throws when delivery fails, so the job that called it is retried.
 */

/** How a decision outcome reads. */
const OUTCOME_WORDS = Object.freeze({
  approve: 'approved',
  request_changes: 'requested changes to',
  reject: 'rejected',
});

/**
 * What happened, in one sentence, for any channel. Built only from the notification's labels.
 * @param {Notification} notification The notification.
 * @returns {string} The sentence.
 */
export function describeNotification(notification) {
  const { kind, stageName, actor } = notification;
  switch (kind) {
    case 'approval_needed':
      return `The ${stageName} package is waiting for approval by ${notification.approverRole ?? 'its approver'}.`;
    case 'draft_ready':
      return `The agent finished drafting the ${stageName} documents.`;
    case 'drafting_paused':
      return `Drafting of the ${stageName} documents paused: the agent failed and needs a re-run.`;
    case 'decision_made':
      return `${actor} ${OUTCOME_WORDS[notification.outcome ?? 'approve']} the ${stageName} package.`;
    default:
      return `${actor} edited an approved ${stageName} document, so its review has reopened.`;
  }
}
