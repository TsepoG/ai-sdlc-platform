// @ts-check
// Audit events in plain words. Pure: an event and stage names in, a sentence out. Only IDs,
// hashes, numbers and short labels are used; never content, notes or feedback.

/** @import { TimelineEvent } from './types.js' */

const HASH_SHOWN = 8;
const COST_DIGITS = 4;

/** How a decision outcome reads. */
const OUTCOME_WORDS = /** @type {Record<string, string>} */ ({
  approve: 'approved',
  request_changes: 'requested changes to',
  reject: 'rejected',
});

/**
 * @typedef {object} Words
 * @property {string} who Who acted, in words.
 * @property {string} stage The event's stage, by name.
 * @property {Record<string, unknown>} data The event's details.
 */

/**
 * A short hash for people.
 * @param {unknown} hash Full hash.
 * @returns {string} Its first characters and an ellipsis.
 */
export function shortHash(hash) {
  return `${String(hash).slice(0, HASH_SHOWN)}…`;
}

/**
 * Who acted: a person's name, "agent", "the platform", or the ID when the name is unknown.
 * @param {TimelineEvent} event Event.
 * @returns {string} The actor.
 */
export function actorOf(event) {
  if (event.actorType === 'agent') {
    return 'agent';
  }
  if (event.actorType === 'system') {
    return 'the platform';
  }
  return event.actorName ?? event.actorId;
}

/** @type {Record<string, (words: Words) => string>} */
const SENTENCES = {
  'initiative.created': ({ who }) => `${who} created the request`,
  'initiative.awaiting_stage': ({ stage }) => `Waiting for ${stage}, which is not enabled yet`,
  'initiative.done': () => 'The Initiative is done',
  'initiative.cancelled': () => 'The Initiative was cancelled',
  'stage_run.started': ({ stage, data }) => `${stage} started (attempt ${data.attempt})`,
  'stage_run.approved': ({ stage }) => `${stage} approved`,
  'stage_run.restarted': ({ data }) => `Review restarted (cycle ${data.cycle})`,
  'stage_run.reopened': ({ who, stage, data }) =>
    `${who} edited an approved document, reopening ${stage} (attempt ${data.attempt})`,
  'stage_run.superseded': () => 'A stage run was superseded',
  'stage_run.upstream_changed': () => 'A later stage now waits: an earlier stage reopened',
  'version.saved': ({ who, data }) => `${who} saved version ${data.number}`,
  'version.carried_over': () => 'An approved version was carried over into the reopened stage',
  'agent_run.requested': ({ who }) => `${who} asked the agent to draft again`,
  'agent_run.started': ({ data }) =>
    `Agent started drafting with ${data.provider} ${data.model} (template ${data.templateVersion})`,
  'agent_run.succeeded': ({ data }) =>
    `Agent drafted ${/** @type {unknown[]} */ (data.outputVersionIds ?? []).length} documents ` +
    `(${Number(data.tokensIn) + Number(data.tokensOut)} tokens, ` +
    `US$ ${Number(data.costUsd).toFixed(COST_DIGITS)})`,
  'agent_run.failed': ({ data }) => `Agent run failed (${data.errorCode})`,
  'agent_run.superseded': () => 'Agent draft discarded (the stage moved on)',
  'agent_run.tool_refused': () => 'Agent was refused a tool it is not allowed to use',
  'step_run.paused': () => 'Drafting paused: the agent failed and needs a re-run',
  'step_run.resumed': ({ who }) => `${who} resumed drafting`,
  'package.submitted': ({ who, stage, data }) =>
    `${who} submitted the ${stage} package for review (hash ${shortHash(data.packageHash)})`,
  'package.superseded': () => 'An earlier package was replaced by a new submission',
  'decision.recorded': ({ who, stage, data }) =>
    `${who} ${OUTCOME_WORDS[String(data.outcome)] ?? String(data.outcome)} the ${stage} package ` +
    `(hash ${shortHash(data.packageHash)})`,
  'question.added': ({ who, data }) =>
    `${who} raised ${data.blocking === true ? 'a blocking' : 'an'} open question`,
  'question.answered': ({ who }) => `${who} answered an open question`,
  'question.deferred': ({ who }) => `${who} left a question for the next stage`,
  'question.superseded': ({ who }) => `${who} dropped an earlier question in a new draft`,
  'comment.added': ({ who }) => `${who} commented on a version`,
};

/**
 * Describe an event in plain words.
 * @param {TimelineEvent} event Event.
 * @param {ReadonlyMap<string, string>} stageNames Stage key → display name.
 * @returns {string} The sentence.
 */
export function describeEvent(event, stageNames) {
  const key = typeof event.data.stageKey === 'string' ? event.data.stageKey : undefined;
  const stage = key === undefined ? 'the stage' : (stageNames.get(key) ?? key);
  // Own keys only: an action named like an Object method (`constructor`) has no sentence.
  if (!Object.hasOwn(SENTENCES, event.action)) {
    return `${actorOf(event)}: ${event.action}`;
  }
  return SENTENCES[event.action]({ who: actorOf(event), stage, data: event.data });
}

/** Detail fields that are safe to show besides IDs and hashes: counts, codes and flags. */
const SAFE_FIELDS = new Set([
  'seq',
  'number',
  'attempt',
  'cycle',
  'outcome',
  'status',
  'errorCode',
  'blocking',
  'tokensIn',
  'tokensOut',
  'costUsd',
  'durationMs',
  'provider',
  'model',
  'templateVersion',
  'agentVersion',
  'stageKey',
  'separationOfDuties',
  'deciderEdited',
  'deciderSubmitted',
  'dataClass',
  'dataConfirmed',
]);

/**
 * Whether a data field may be shown: an ID, a hash, or a listed count, code or flag.
 * @param {string} name Field name.
 * @returns {boolean} Whether it is safe.
 */
function safeField(name) {
  return /(?:Ids?|Hash)$/.test(name) || SAFE_FIELDS.has(name);
}

/**
 * The event's details that may be shown: its IDs and hashes, and the data fields that are IDs,
 * hashes, numbers or codes. Anything else (titles, text) stays out.
 * @param {TimelineEvent} event Event.
 * @returns {[string, string][]} Label and value pairs.
 */
export function eventDetails(event) {
  /** @type {[string, string][]} */
  const details = [
    ['Event', event.id],
    ['Sequence', event.seq],
    [event.entityType, event.entityId],
    ['Hash', event.hash],
    ['Previous hash', event.prevHash],
  ];
  for (const [name, value] of Object.entries(event.data)) {
    if (safeField(name) && value !== null && value !== undefined) {
      details.push([name, Array.isArray(value) ? value.join(', ') : String(value)]);
    }
  }
  return details;
}
