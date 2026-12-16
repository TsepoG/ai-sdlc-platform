// @ts-check
import { fastifyRateLimit as rateLimit } from '@fastify/rate-limit';
import { fastify, LogController } from 'fastify';
import { errorHandler, notFoundHandler } from './error-handler.js';
import { generateRequestId, REQUEST_ID_HEADER, REQUEST_ID_LOG_LABEL } from './request-id.js';
import { ConfigError } from '../errors/index.js';
import { createIdentify } from './identity.js';
import { authRoutes } from './routes/auth.js';
import { oidcRoutes } from './routes/oidc.js';
import { platformInfoRoutes } from './routes/platform-info.js';
import { registerSecurity } from './security.js';
import { healthRoutes } from './routes/health.js';
import { readyRoutes } from './routes/ready.js';
import { stagesRoutes } from './routes/stages.js';
import { webAppRoutes } from './routes/web-app.js';
import { workflowRoutes } from './routes/workflow.js';

/**
 * @typedef {import('fastify').FastifyInstance<
 *   import('fastify').RawServerDefault,
 *   import('node:http').IncomingMessage,
 *   import('node:http').ServerResponse,
 *   import('pino').Logger
 * >} AppServer Fastify instance typed with the shared pino logger.
 */

/** @type {import('./routes/platform-info.js').PlatformInfo} */
const DEFAULT_PLATFORM_INFO = Object.freeze({
  dataClass: 'synthetic',
  externalModel: false,
  dataConfirmationRequired: false,
});

/**
 * Register the sign-in routes: `/me`, sign-out and dev sign-in when there is a sign-in service,
 * and the provider's login and callback with `AUTH_MODE=oidc`.
 * @param {AppServer} app Fastify instance.
 * @param {{ config: import('../config/index.js').Config, auth: import('../auth/index.js').AuthService | undefined, oidc: import('../auth/index.js').OidcClient | undefined, identify: import('./identity.js').Identify }} deps
 *   Configuration, sign-in service, OIDC client and caller resolver.
 * @returns {void}
 * @throws {ConfigError} When OIDC sign-in is configured without a sign-in service and client.
 */
function registerAuthRoutes(app, { config, auth, oidc, identify }) {
  const provider = config.auth.oidc;
  if (provider !== undefined && (auth === undefined || oidc === undefined)) {
    throw new ConfigError('AUTH_MODE is oidc but no sign-in service or OIDC client was provided');
  }
  if (auth === undefined) {
    return;
  }
  app.register(rateLimit, { global: false });
  app.register(authRoutes, {
    auth,
    identify,
    authMode: config.authMode,
    providerLogoutUrl: oidc?.logoutUrl,
  });
  if (provider !== undefined && oidc !== undefined) {
    app.register(oidcRoutes, {
      auth,
      oidc,
      publicBaseUrl: config.auth.publicBaseUrl,
      mapping: { groupsClaim: provider.groupsClaim, roleGroupMap: provider.roleGroupMap },
    });
  }
}

/**
 * Build the Fastify app. Does not listen; the caller decides how to serve it.
 * @param {object} deps Dependencies.
 * @param {import('../config/index.js').Config} deps.config Validated configuration.
 * @param {import('pino').Logger} deps.logger Shared logger.
 * @param {ReadonlyArray<import('../stages/index.js').StageDefinition>} deps.stages Validated stages.
 * @param {() => Promise<boolean>} deps.readiness Whether dependencies (the database) are reachable.
 * @param {import('../initiatives/index.js').WorkflowService} [deps.workflow] Workflow service; its
 *   routes are registered only when config enables the workflow API.
 * @param {import('../auth/index.js').AuthService} [deps.auth] Sign-in service; without it (no
 *   database) there are no sessions and no auth routes.
 * @param {import('../auth/index.js').OidcClient} [deps.oidc] OpenID Connect client; required
 *   with `AUTH_MODE=oidc`.
 * @param {string} [deps.webRoot] Absolute path of the built web app; served under `/app/` when
 *   given.
 * @param {import('./routes/platform-info.js').PlatformInfo} [deps.platformInfo] Data class and
 *   model facts for the web app's warnings; served with the workflow API (default: synthetic, no
 *   external model).
 * @returns {AppServer} Configured Fastify instance.
 * @throws {ConfigError} When the workflow API is enabled without a workflow service, or OIDC
 *   sign-in without a sign-in service and client.
 */
export function buildServer({
  config,
  logger,
  stages,
  readiness,
  workflow,
  auth,
  oidc,
  webRoot,
  platformInfo = DEFAULT_PLATFORM_INFO,
}) {
  const app = fastify({
    loggerInstance: logger,
    genReqId: generateRequestId,
    logController: new LogController({ requestIdLogLabel: REQUEST_ID_LOG_LABEL }),
    // Behind the ALB, the client address is the one it reports (the rate limit keys on it).
    trustProxy: (_address, hop) => hop < config.auth.trustProxyHops,
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  registerSecurity(app, {
    publicOrigin: config.auth.publicBaseUrl,
    // curl and tests with dev headers send neither Origin nor Sec-Fetch-Site (local/test only).
    allowNonBrowser: config.authMode === 'dev-headers',
  });
  const identify = createIdentify({ auth, authMode: config.authMode });
  registerAuthRoutes(app, { config, auth, oidc, identify });
  app.register(healthRoutes, { version: config.appVersion });
  app.register(stagesRoutes, { stages });
  app.register(readyRoutes, { readiness });
  if (config.workflowApiEnabled) {
    if (workflow === undefined) {
      throw new ConfigError('The workflow API is enabled but no workflow service was provided');
    }
    app.register(workflowRoutes, { workflow, identify });
    app.register(platformInfoRoutes, { info: platformInfo, identify });
  }
  if (webRoot !== undefined) {
    app.register(webAppRoutes, { root: webRoot });
  }
  return app;
}
