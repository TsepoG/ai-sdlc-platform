// @ts-check
import { fastifyCookie } from '@fastify/cookie';
import { fastifyHelmet } from '@fastify/helmet';
import { assertSameOrigin } from '../auth/index.js';

const ONE_YEAR_SECONDS = 31_536_000;
const SELF = "'self'";
const NONE = "'none'";

/**
 * Security headers for every response: a strict CSP (no inline script or style), HSTS, no framing,
 * no MIME sniffing, and a referrer policy that keeps paths on this origin. `same-origin` rather
 * than `no-referrer`, because browsers send `Origin: null` on POSTs under `no-referrer`, which
 * would defeat the origin check.
 * @type {import('@fastify/helmet').FastifyHelmetOptions}
 */
export const HELMET_OPTIONS = {
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: [SELF],
      scriptSrc: [SELF],
      styleSrc: [SELF],
      imgSrc: [SELF, 'data:'],
      fontSrc: [SELF],
      connectSrc: [SELF],
      objectSrc: [NONE],
      baseUri: [NONE],
      formAction: [SELF],
      frameAncestors: [NONE],
    },
  },
  strictTransportSecurity: { maxAge: ONE_YEAR_SECONDS, includeSubDomains: true },
  xFrameOptions: { action: 'deny' },
  referrerPolicy: { policy: 'same-origin' },
};

/**
 * Register cookies, security headers and the CSRF check on the root instance, so they apply to
 * every route (both plugins are global; a hook added here is too).
 * @param {import('./build-server.js').AppServer} app Root Fastify instance.
 * @param {{ publicOrigin: string, allowNonBrowser: boolean }} options The platform's origin, and
 *   whether state-changing requests with no `Origin` or `Sec-Fetch-Site` may pass (dev headers).
 * @returns {void}
 */
export function registerSecurity(app, options) {
  app.register(fastifyCookie);
  app.register(fastifyHelmet, HELMET_OPTIONS);
  app.addHook('preHandler', async (request) => {
    // A route that doesn't exist changes nothing: let it answer 404 (the deploy smoke test
    // relies on that while the workflow API is off).
    if (!request.is404) {
      assertSameOrigin(request, options);
    }
  });
}
