// @ts-check
import { z } from 'zod';
import { SESSION_COOKIE } from '../identity.js';
import { parseInput } from './workflow-schemas.js';

/** Where the app lives (ADR 0008); sign-out and sign-in land here. */
export const APP_HOME = '/';

const MAX_NAME = 200;
const AUTH_REQUESTS_PER_MINUTE = 30;
const ONE_MINUTE_MS = 60_000;

/** Rate limit on every `/auth/*` route, per client address. */
export const AUTH_RATE_LIMIT = Object.freeze({
  max: AUTH_REQUESTS_PER_MINUTE,
  timeWindow: ONE_MINUTE_MS,
});
const ROLE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** POST /auth/dev-sign-in: local and test only. */
const devSignInBody = z.strictObject({
  userId: z.string().regex(/^[\w.@-]{1,128}$/),
  name: z.string().trim().min(1).max(MAX_NAME),
  email: z.email().max(MAX_NAME),
  roles: z.array(z.string().regex(ROLE)).max(MAX_NAME),
});

/** Cookie attributes for the session: never readable by script, sent only over HTTPS. */
const COOKIE_OPTIONS = /** @type {const} */ ({
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
});

/**
 * @typedef {object} AuthRoutesOptions
 * @property {import('../../auth/index.js').AuthService} auth Sign-in service.
 * @property {import('../identity.js').Identify} identify Caller resolver.
 * @property {import('../../config/index.js').AuthMode} authMode Auth mode; the dev sign-in exists only with
 *   `dev-headers`, which config allows only locally and in tests.
 * @property {() => Promise<string | undefined>} [providerLogoutUrl] Where to send the browser to
 *   end the provider's session too, if there is a provider and it has a sign-out URL.
 */

/**
 * Set the session cookie for a new session.
 * @param {import('fastify').FastifyReply} reply Reply.
 * @param {{ token: string, expiresAt: Date }} session New session.
 * @returns {void}
 */
export function setSessionCookie(reply, { token, expiresAt }) {
  reply.setCookie(SESSION_COOKIE, token, { ...COOKIE_OPTIONS, expires: expiresAt });
}

/**
 * End the caller's session, if they have one, and clear its cookie. Used at sign-out, and at
 * sign-in so the session ID is always rotated.
 * @param {import('fastify').FastifyRequest} request Request.
 * @param {import('fastify').FastifyReply} reply Reply.
 * @param {import('../../auth/index.js').AuthService} auth Sign-in service.
 * @returns {Promise<void>}
 */
export async function endSession(request, reply, auth) {
  const token = request.cookies[SESSION_COOKIE];
  if (token !== undefined) {
    await auth.signOut(token);
    reply.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
  }
}

/**
 * The caller as the UI shows them.
 * @param {import('../identity.js').Caller} caller Caller.
 * @returns {{ id: string, name: string, email: string | null, roles: string[] }} Profile.
 */
function profileOf({ actor, roles, user }) {
  return {
    id: actor.id,
    name: user?.displayName ?? actor.id,
    email: user?.email ?? null,
    roles,
  };
}

/**
 * Register `GET /me`, `GET /auth/methods`, `POST /auth/logout` and (local and test only)
 * `POST /auth/dev-sign-in`.
 * @param {import('fastify').FastifyInstance} app Fastify instance.
 * @param {AuthRoutesOptions} options Options.
 * @returns {Promise<void>} Resolves when registered.
 */
export async function authRoutes(app, { auth, identify, authMode, providerLogoutUrl }) {
  // A signed-in caller with no role still gets their profile, so the app can say "no access".
  app.get('/me', async (request) => profileOf(await identify(request)));

  // How the web app should offer sign-in: through the provider, or the local dev form.
  app.get('/auth/methods', { config: { rateLimit: AUTH_RATE_LIMIT } }, async () => ({
    provider: authMode === 'oidc',
    devSignIn: authMode === 'dev-headers',
  }));

  app.post('/auth/logout', { config: { rateLimit: AUTH_RATE_LIMIT } }, async (request, reply) => {
    await endSession(request, reply, auth);
    return { redirectTo: (await providerLogoutUrl?.()) ?? APP_HOME };
  });

  if (authMode !== 'dev-headers') {
    return;
  }
  // A normal session for a chosen user and roles, so the web app runs locally with no IdP.
  app.post(
    '/auth/dev-sign-in',
    { config: { rateLimit: AUTH_RATE_LIMIT } },
    async (request, reply) => {
      const input = parseInput(devSignInBody, request.body);
      await endSession(request, reply, auth);
      const session = await auth.signIn(
        { subject: `dev:${input.userId}`, email: input.email, displayName: input.name },
        input.roles,
        'dev',
      );
      setSessionCookie(reply, session);
      return profileOf({
        actor: { type: 'user', id: session.user.id },
        roles: input.roles,
        user: session.user,
      });
    },
  );
}
