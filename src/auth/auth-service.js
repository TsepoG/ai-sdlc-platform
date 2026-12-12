// @ts-check
import { appendAuditEvent } from '../audit/index.js';
import { withTransaction } from '../db/index.js';
import { saveAuthRequest, takeAuthRequest } from './auth-requests.js';
import { createSession, deleteExpired, deleteSession, findSession } from './session-store.js';
import { upsertUser } from './users.js';

/** @import { Session, SessionLifetimes, SessionUser } from './session-store.js' */
/** @import { UserProfile } from './users.js' */
/** @import { AuthRequest } from './auth-requests.js' */

/** How long someone has to finish signing in at the provider. */
export const AUTH_REQUEST_TTL_MS = 600_000;

/**
 * @typedef {object} AuthService
 * @property {(profile: UserProfile, roles: ReadonlyArray<string>, method: string) => Promise<{ token: string, expiresAt: Date, user: SessionUser }>} signIn
 *   Record the person and start a new session (audited as `user.signed_in`).
 * @property {(token: string) => Promise<Session | undefined>} findSession
 *   The live session for a cookie token, if any.
 * @property {(token: string) => Promise<void>} signOut
 *   End a session (audited as `user.signed_out` when one existed).
 * @property {() => Promise<{ sessions: number, authRequests: number }>} deleteExpired
 *   Delete expired sessions and unfinished sign-ins.
 * @property {(request: AuthRequest) => Promise<string>} saveAuthRequest
 *   Remember a sign-in sent to the provider; returns the token for its cookie.
 * @property {(token: string) => Promise<AuthRequest | undefined>} takeAuthRequest
 *   Take (and delete) a pending sign-in, unless it has expired.
 */

/**
 * Create the sign-in service: users, sessions and their audit events, each change in one
 * transaction. Audit events carry who and how, never tokens or claims.
 * @param {{ pool: import('pg').Pool, lifetimes: SessionLifetimes, now?: () => Date }} deps
 *   Pool, session lifetimes and clock.
 * @returns {AuthService} The service.
 */
export function createAuthService({ pool, lifetimes, now = () => new Date() }) {
  return {
    signIn: (profile, roles, method) =>
      withTransaction(pool, async (tx) => {
        const at = now();
        const user = await upsertUser(tx, profile, at);
        const session = await createSession(tx, { userId: user.id, roles }, { lifetimes, now: at });
        await audit(tx, user.id, 'user.signed_in', { method, roles: [...roles] }, at);
        return { ...session, user };
      }),
    findSession: (token) => findSession(pool, token, { lifetimes, now: now() }),
    signOut: (token) =>
      withTransaction(pool, async (tx) => {
        const userId = await deleteSession(tx, token);
        if (userId !== undefined) {
          await audit(tx, userId, 'user.signed_out', {}, now());
        }
      }),
    deleteExpired: () => deleteExpired(pool, { lifetimes, now: now() }),
    saveAuthRequest: (request) =>
      saveAuthRequest(pool, request, { now: now(), ttlMs: AUTH_REQUEST_TTL_MS }),
    takeAuthRequest: (token) => takeAuthRequest(pool, token, now()),
  };
}

/**
 * Append a sign-in audit event, by and about the user.
 * @param {import('pg').PoolClient} tx Transaction.
 * @param {string} userId User ID.
 * @param {string} action Audit action.
 * @param {Record<string, unknown>} data Details (no tokens, no claims).
 * @param {Date} at When it happened.
 * @returns {Promise<void>}
 */
async function audit(tx, userId, action, data, at) {
  await appendAuditEvent(
    tx,
    { actorType: 'user', actorId: userId, action, entityType: 'user', entityId: userId, data },
    { now: () => at },
  );
}
