// @ts-check
import { hashToken, newToken } from './tokens.js';

/** Write `last_seen_at` at most this often, so reads don't each cost a write. */
const TOUCH_INTERVAL_MS = 60_000;

/** @typedef {import('pg').Pool | import('pg').PoolClient} Db A pool, or a transaction. */

/**
 * @typedef {object} SessionLifetimes
 * @property {number} idleMs A session unused for this long ends.
 * @property {number} maxMs A session ends this long after sign-in, however busy.
 */

/**
 * @typedef {object} SessionUser
 * @property {string} id User ID: the actor ID in versions, decisions and audit events.
 * @property {string} email Email address.
 * @property {string} displayName Name shown in the UI.
 */

/**
 * @typedef {object} Session
 * @property {SessionUser} user Who is signed in.
 * @property {string[]} roles Their roles, from their groups at sign-in.
 */

/**
 * Start a session and return its token. Only the token's hash is stored.
 * @param {Db} db Pool or transaction.
 * @param {{ userId: string, roles: ReadonlyArray<string> }} input Who, with which roles.
 * @param {{ lifetimes: SessionLifetimes, now: Date }} options Lifetimes and current time.
 * @returns {Promise<{ token: string, expiresAt: Date }>} The token for the cookie, and when the
 *   session ends at the latest.
 */
export async function createSession(db, { userId, roles }, { lifetimes, now }) {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + lifetimes.maxMs);
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, roles, created_at, last_seen_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [hashToken(token), userId, [...roles], now, expiresAt],
  );
  return { token, expiresAt };
}

/**
 * Find the live session for a token: not past its absolute expiry, and used within the idle
 * timeout. Marks it as seen (at most once a minute).
 * @param {Db} db Pool or transaction.
 * @param {string} token Token from the cookie.
 * @param {{ lifetimes: SessionLifetimes, now: Date }} options Lifetimes and current time.
 * @returns {Promise<Session | undefined>} The session, or undefined when there is none.
 */
export async function findSession(db, token, { lifetimes, now }) {
  const tokenHash = hashToken(token);
  const { rows } = await db.query(
    `SELECT s.roles, s.last_seen_at, u.id, u.email, u.display_name
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2
       AND s.last_seen_at > $2::timestamptz - make_interval(secs => $3 / 1000.0)`,
    [tokenHash, now, lifetimes.idleMs],
  );
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  if (now.getTime() - row.last_seen_at.getTime() >= TOUCH_INTERVAL_MS) {
    await db.query('UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1', [tokenHash, now]);
  }
  return {
    user: { id: row.id, email: row.email, displayName: row.display_name },
    roles: row.roles,
  };
}

/**
 * End a session.
 * @param {Db} db Pool or transaction.
 * @param {string} token Token from the cookie.
 * @returns {Promise<string | undefined>} The user whose session it was, if it existed.
 */
export async function deleteSession(db, token) {
  const { rows } = await db.query('DELETE FROM sessions WHERE token_hash = $1 RETURNING user_id', [
    hashToken(token),
  ]);
  return rows[0]?.user_id;
}

/**
 * Delete sessions past their absolute expiry or idle timeout, and sign-ins never finished.
 * @param {Db} db Pool or transaction.
 * @param {{ lifetimes: SessionLifetimes, now: Date }} options Lifetimes and current time.
 * @returns {Promise<{ sessions: number, authRequests: number }>} How many rows were deleted.
 */
export async function deleteExpired(db, { lifetimes, now }) {
  const sessions = await db.query(
    `DELETE FROM sessions WHERE expires_at <= $1
       OR last_seen_at <= $1::timestamptz - make_interval(secs => $2 / 1000.0)`,
    [now, lifetimes.idleMs],
  );
  const authRequests = await db.query('DELETE FROM auth_requests WHERE expires_at <= $1', [now]);
  return { sessions: sessions.rowCount ?? 0, authRequests: authRequests.rowCount ?? 0 };
}
