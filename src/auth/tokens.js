// @ts-check
import { createHash, randomBytes } from 'node:crypto';

/** 256 bits of randomness for session and sign-in tokens. */
const TOKEN_BYTES = 32;

/**
 * A new random token for a cookie: 256 bits, base64url.
 * @returns {string} The token.
 */
export function newToken() {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/**
 * The form a token is stored in: its SHA-256, hex. The database never holds the token itself,
 * so reading it never yields a usable cookie.
 * @param {string} token Token from a cookie.
 * @returns {string} Hex SHA-256 of the token.
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
