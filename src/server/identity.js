// @ts-check
import { NoAccessError, UnauthenticatedError } from '../errors/index.js';
import { DEV_USER_HEADER, resolveIdentity } from './dev-identity.js';

/** Session cookie: `__Host-` means Secure, Path=/ and no Domain, so no other host can set it. */
export const SESSION_COOKIE = '__Host-session';

/**
 * @typedef {object} Caller
 * @property {import('../initiatives/index.js').Actor} actor The caller.
 * @property {string[]} roles Their roles (may be empty: signed in, but no access).
 * @property {import('../auth/index.js').SessionUser | undefined} user Their profile, when they
 *   signed in (absent for dev headers).
 */

/**
 * @callback Identify
 * @param {import('fastify').FastifyRequest} request Request.
 * @returns {Promise<Caller>} Who is calling.
 * @throws {UnauthenticatedError} When there is no session (or dev headers, where allowed).
 */

/**
 * Create the function that works out who is calling: a session cookie first, then (local and
 * test only) the dev headers.
 * @param {{ auth: import('../auth/index.js').AuthService | undefined, authMode: import('../config/index.js').AuthMode }} deps
 *   Sign-in service (absent when the app has no database) and auth mode.
 * @returns {Identify} The resolver.
 */
export function createIdentify({ auth, authMode }) {
  return async (request) => {
    const token = request.cookies?.[SESSION_COOKIE];
    if (auth !== undefined && token !== undefined) {
      const session = await auth.findSession(token);
      if (session !== undefined) {
        return {
          actor: { type: 'user', id: session.user.id },
          roles: session.roles,
          user: session.user,
        };
      }
    }
    if (authMode === 'dev-headers' && request.headers[DEV_USER_HEADER] !== undefined) {
      return { ...resolveIdentity(request, authMode), user: undefined };
    }
    throw new UnauthenticatedError('Sign in to continue');
  };
}

/**
 * The caller, who must hold at least one platform role: signed in but unmapped means no access.
 * @param {Identify} identify Resolver.
 * @param {import('fastify').FastifyRequest} request Request.
 * @returns {Promise<Caller>} The caller.
 * @throws {UnauthenticatedError} When there is no identity.
 * @throws {NoAccessError} When the caller has no role.
 */
export async function requireMember(identify, request) {
  const caller = await identify(request);
  if (caller.roles.length === 0) {
    throw new NoAccessError('Your account has no platform role; ask an admin for access');
  }
  return caller;
}
