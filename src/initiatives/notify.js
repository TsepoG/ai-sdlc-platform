// @ts-check
// Queue Teams (or log) notifications in the outbox, inside the transaction that made the change,
// so a notice exists if and only if the change committed. The payload holds labels and a link
// only: never artifact content, notes or feedback.
import { enqueueJob } from '../jobs/index.js';
import { NOTIFY_JOB_TYPE } from '../notifications/index.js';
import { audit, workflowTransaction } from './context.js';
import { stageByKey } from './plan.js';

/** @import { Notification, NotificationKind } from '../notifications/index.js' */
/** @import { AuditActor, WorkflowDeps } from './context.js' */

/** Attempts before a notification fails for good (the worker backs off between them). */
export const NOTIFY_MAX_ATTEMPTS = 5;

/**
 * @typedef {object} NotificationEvent
 * @property {NotificationKind} kind What happened.
 * @property {string} initiativeId Initiative.
 * @property {string} stageKey Stage it happened in.
 * @property {AuditActor} actor Who acted.
 * @property {string} eventId ID of the record that happened (gate run, agent run, decision,
 *   stage run or step run), so the same event is never queued twice.
 * @property {'approve' | 'request_changes' | 'reject'} [outcome] The decision, for `decision_made`.
 * @property {string} [approverRole] Who must decide, for `approval_needed`.
 */

/**
 * How the actor is named: a person's display name (their ID if they never signed in), "agent"
 * or "the platform".
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {AuditActor} actor Who acted.
 * @returns {Promise<string>} The name.
 */
async function actorName(tx, actor) {
  if (actor.type === 'agent') {
    return 'agent';
  }
  if (actor.type === 'system') {
    return 'the platform';
  }
  const { rows } = await tx.query('SELECT display_name FROM users WHERE id::text = $1', [actor.id]);
  return rows[0]?.display_name ?? actor.id;
}

/**
 * Queue a notification for a workflow event in the caller's transaction.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {NotificationEvent} event What happened.
 * @returns {Promise<void>}
 */
export async function queueNotification(tx, deps, event) {
  const { rows } = await tx.query('SELECT key, title FROM initiatives WHERE id = $1', [
    event.initiativeId,
  ]);
  /** @type {Notification} */
  const notification = {
    kind: event.kind,
    initiative: { key: rows[0].key, title: rows[0].title },
    link: `${deps.publicBaseUrl ?? ''}/app/initiatives/${event.initiativeId}`,
    stageName: stageByKey(deps.stages, event.stageKey).name,
    actor: await actorName(tx, event.actor),
    ...(event.outcome === undefined ? {} : { outcome: event.outcome }),
    ...(event.approverRole === undefined ? {} : { approverRole: event.approverRole }),
  };
  await enqueueJob(
    tx,
    {
      type: NOTIFY_JOB_TYPE,
      payload: { initiativeId: event.initiativeId, notification },
      idempotencyKey: `notify:${event.kind}:${event.eventId}`,
      maxAttempts: NOTIFY_MAX_ATTEMPTS,
    },
    { now: deps.now },
  );
}

/** The platform's own identity, for notices it could not deliver. */
/** @type {AuditActor} */
const NOTIFIER_ACTOR = { type: 'system', id: 'notifier' };

/**
 * Record that a notification failed for good: an audit event with its kind only, so the
 * Initiative's history shows that a notice was never delivered.
 * @param {WorkflowDeps} deps Dependencies.
 * @param {{ jobId: string, initiativeId: string, kind: string }} failure The job and what it was
 *   about.
 * @returns {Promise<void>}
 */
export function recordNotificationFailure(deps, { jobId, initiativeId, kind }) {
  return workflowTransaction(deps, async (tx) => {
    audit(
      tx,
      deps,
      NOTIFIER_ACTOR,
      'notification.failed',
      { type: 'job', id: jobId },
      initiativeId,
      { kind },
    );
  });
}
