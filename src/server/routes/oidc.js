// @ts-check
import { z } from 'zod';
import { identityFromClaims } from '../../auth/index.js';
import { AUTH_RATE_LIMIT, APP_HOME, endSession, setSessionCookie } from './auth.js';

/** Short-lived cookie tying the callback to the browser that started the sign-in. */
export const SIGN_IN_COOKIE = '__Host-signin';
const SIGN_IN_COOKIE_SECONDS = 600;
const MAX_RETURN_TO = 2048;

/** A path on this site to come back to; never another host (`//host`, `/\host`). */
const returnTo = z
  .string()
  .max(MAX_RETURN_TO)
  .regex(/^\/(?![/\\])/)
  .catch(APP_HOME);

/**
 * @typedef {object} OidcRoutesOptions
 * @property {import('../../auth/index.js').AuthService} auth Sign-in service.
 * @property {import('../../auth/index.js').OidcClient} oidc OpenID Connect client.
 * @property {string} publicBaseUrl Origin the provider sends people back to.
 * @property {{ groupsClaim: string, roleGroupMap: Readonly<Record<string, string>> }} mapping
 *   Groups claim and group → role mapping.
 */

/**
 * Register `GET /auth/login` and `GET /auth/callback`: the authorization code flow with PKCE,
 * `state` and `nonce`, run by the server so the browser never holds a token.
 * @param {import('fastify').FastifyInstance} app Fastify instance.
 * @param {OidcRoutesOptions} options Options.
 * @returns {Promise<void>} Resolves when registered.
 */
export async function oidcRoutes(app, { auth, oidc, publicBaseUrl, mapping }) {
  const cookieOptions = /** @type {const} */ ({
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
  });

  app.get('/auth/login', { config: { rateLimit: AUTH_RATE_LIMIT } }, async (request, reply) => {
    const query = /** @type {Record<string, unknown>} */ (request.query);
    const start = await oidc.startAuthorization();
    const token = await auth.saveAuthRequest({
      state: start.state,
      nonce: start.nonce,
      codeVerifier: start.codeVerifier,
      returnTo: returnTo.parse(query.returnTo),
    });
    reply.setCookie(SIGN_IN_COOKIE, token, { ...cookieOptions, maxAge: SIGN_IN_COOKIE_SECONDS });
    return reply.redirect(start.url.href);
  });

  app.get('/auth/callback', { config: { rateLimit: AUTH_RATE_LIMIT } }, async (request, reply) => {
    const token = request.cookies[SIGN_IN_COOKIE];
    reply.clearCookie(SIGN_IN_COOKIE, cookieOptions);
    const pending = token === undefined ? undefined : await auth.takeAuthRequest(token);
    if (pending === undefined) {
      return reply.redirect(`${APP_HOME}?signInError=expired`);
    }
    /** @type {ReturnType<typeof identityFromClaims>} */
    let identity;
    try {
      const claims = await oidc.finishAuthorization(new URL(request.url, publicBaseUrl), pending);
      identity = identityFromClaims(claims, mapping);
    } catch (error) {
      // Name and code only: provider errors can echo request details.
      const { name, code } = /** @type {{ name?: string, code?: string }} */ (error);
      request.log.warn({ error: { name, code } }, 'sign-in failed');
      return reply.redirect(`${APP_HOME}?signInError=failed`);
    }
    await endSession(request, reply, auth);
    setSessionCookie(reply, await auth.signIn(identity.profile, identity.roles, 'oidc'));
    return reply.redirect(pending.returnTo);
  });
}
