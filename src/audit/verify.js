// @ts-check
import { withReadSnapshot } from '../db/index.js';
import { chainHash, GENESIS_HASH } from './chain.js';
import { SELECT_BATCH_AFTER, toStoredEvent } from './read.js';

/** @import { AuditRow } from './read.js' */

const DEFAULT_BATCH_SIZE = 500;

/**
 * @typedef {object} ChainBreak
 * @property {string} seq Sequence number where the chain stops verifying.
 * @property {string | null} id Event ID there (null when the break is in the chain head, or in
 *   another Initiative's event when one Initiative was asked about).
 * @property {'broken_link' | 'hash_mismatch' | 'head_mismatch'} reason `broken_link`: the event
 *   doesn't point at the one before it (one was removed or reordered); `hash_mismatch`: the
 *   event was changed; `head_mismatch`: events after the last one were removed.
 */

/**
 * @typedef {{ ok: true, checked: number } | { ok: false, checked: number, firstBreak: ChainBreak }} ChainVerification
 */

/**
 * Recompute the whole audit chain and report the first place it no longer verifies. It reads
 * every event and the chain head from one REPEATABLE READ snapshot, so an append committing
 * meanwhile can never look like tampering.
 *
 * With an Initiative, the whole chain is still verified (its events link to other Initiatives'
 * events, so they can't be checked alone), but `checked` counts only its events, and a break's
 * event ID is given only when the event is its own.
 * @param {import('pg').Pool} pool Connection pool.
 * @param {{ batchSize?: number, initiativeId?: string }} [options] Events read per query, and
 *   the Initiative the caller is looking at.
 * @returns {Promise<ChainVerification>} Whether the chain verifies, and how many events were checked.
 * @throws {Error} When the database cannot be read.
 */
export function verifyAuditChain(pool, { batchSize = DEFAULT_BATCH_SIZE, initiativeId } = {}) {
  return withReadSnapshot(pool, (tx) => verifySnapshot(tx, batchSize, initiativeId));
}

/**
 * Verify the chain inside an open snapshot.
 * @param {import('pg').PoolClient} db Connection inside a REPEATABLE READ transaction.
 * @param {number} batchSize Events read per query.
 * @param {string | undefined} initiativeId Initiative whose events are counted, if any.
 * @returns {Promise<ChainVerification>} The result.
 */
async function verifySnapshot(db, batchSize, initiativeId) {
  let expectedPrev = GENESIS_HASH;
  let lastSeq = '0';
  let checked = 0;
  for (;;) {
    const { rows } = await db.query(SELECT_BATCH_AFTER, [lastSeq, batchSize]);
    for (const event of /** @type {AuditRow[]} */ (rows).map(toStoredEvent)) {
      const reason = breakIn(event, expectedPrev);
      if (reason !== null) {
        return broken(checked, event.seq, ownId(event, initiativeId), reason);
      }
      expectedPrev = event.hash;
      lastSeq = event.seq;
      checked += Number(counts(event, initiativeId));
    }
    if (rows.length < batchSize) {
      break;
    }
  }
  const { rows: heads } = await db.query('SELECT last_seq, last_hash FROM audit_chain_head');
  const head = /** @type {{ last_seq: string, last_hash: string }} */ (heads[0]);
  if (String(head.last_seq) !== lastSeq || head.last_hash !== expectedPrev) {
    return broken(checked, String(head.last_seq), null, 'head_mismatch');
  }
  return { ok: true, checked };
}

/**
 * Whether an event counts towards the result: every event, or only the asked Initiative's.
 * @param {{ initiativeId: string | null }} event The event.
 * @param {string | undefined} initiativeId Initiative asked about, if any.
 * @returns {boolean} Whether it counts.
 */
function counts(event, initiativeId) {
  return initiativeId === undefined || event.initiativeId === initiativeId;
}

/**
 * The event's ID when it may be shown: never another Initiative's.
 * @param {{ id: string, initiativeId: string | null }} event The event.
 * @param {string | undefined} initiativeId Initiative asked about, if any.
 * @returns {string | null} Its ID, or null.
 */
function ownId(event, initiativeId) {
  return counts(event, initiativeId) ? event.id : null;
}

/**
 * What is wrong with one event, if anything.
 * @param {import('./read.js').StoredAuditEvent} event The event.
 * @param {string} expectedPrev Hash of the event before it.
 * @returns {'broken_link' | 'hash_mismatch' | null} The reason it breaks the chain, or null.
 */
function breakIn(event, expectedPrev) {
  if (event.prevHash !== expectedPrev) {
    return 'broken_link';
  }
  return chainHash(event.prevHash, event) === event.hash ? null : 'hash_mismatch';
}

/**
 * Build a failed verification result.
 * @param {number} checked Events that verified before the break.
 * @param {string} seq Where the break is.
 * @param {string | null} id Event ID there, if any.
 * @param {ChainBreak['reason']} reason What is wrong.
 * @returns {ChainVerification} The result.
 */
function broken(checked, seq, id, reason) {
  return { ok: false, checked, firstBreak: { seq, id, reason } };
}
