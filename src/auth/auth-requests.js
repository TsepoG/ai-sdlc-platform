// @ts-check
import { hashToken, newToken } from './tokens.js';

/**
 * @typedef {object} AuthRequest
 * @property {string} state Value the provider must echo back.
 * @property {string} nonce Value the ID token must carry.
 * @property {string} codeVerifier PKCE verifier proving the callback belongs to this sign-in.
 * @property {string} returnTo Path to go to after sign-in.
 */

/**
 * Remember a sign-in that has been sent to the provider, under a new token for a short-lived
 * cookie. Only the token's hash is stored.
 * @param {import('./session-store.js').Db} db Pool or transaction.
 * @param {AuthRequest} request What the callback must check.
 * @param {{ now: Date, ttlMs: number }} options Current time and how long the sign-in may take.
 * @returns {Promise<string>} The token for the cookie.
 */
export async function saveAuthRequest(db, request, { now, ttlMs }) {
  const token = newToken();
  await db.query(
    `INSERT INTO auth_requests (token_hash, state, nonce, code_verifier, return_to, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      hashToken(token),
      request.state,
      request.nonce,
      request.codeVerifier,
      request.returnTo,
      new Date(now.getTime() + ttlMs),
    ],
  );
  return token;
}

/**
 * Take a pending sign-in: it is deleted as it is read, so a callback can be used only once.
 * @param {import('./session-store.js').Db} db Pool or transaction.
 * @param {string} token Token from the cookie.
 * @param {Date} now Current time.
 * @returns {Promise<AuthRequest | undefined>} The sign-in, or undefined if unknown or expired.
 */
export async function takeAuthRequest(db, token, now) {
  const { rows } = await db.query(
    `DELETE FROM auth_requests WHERE token_hash = $1
     RETURNING state, nonce, code_verifier, return_to, expires_at`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (row === undefined || row.expires_at <= now) {
    return undefined;
  }
  return {
    state: row.state,
    nonce: row.nonce,
    codeVerifier: row.code_verifier,
    returnTo: row.return_to,
  };
}
