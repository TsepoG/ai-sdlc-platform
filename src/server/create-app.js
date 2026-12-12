// @ts-check
import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  AUTH_CLEANUP_JOB_TYPE,
  createAuthCleanupHandler,
  createAuthService,
  createOidcClient,
  scheduleAuthCleanup,
} from '../auth/index.js';
import { createContentStore } from '../content/index.js';
import { createPool, migrate, pingDatabase } from '../db/index.js';
import { ConfigError, StageConfigError } from '../errors/index.js';
import { createNotificationFailureRecorder, createWorkflowService } from '../initiatives/index.js';
import { createNotifyHandler, NOTIFY_JOB_TYPE } from '../notifications/index.js';
import { AGENT_RUN_JOB_TYPE, createJobWorker, createLogHandler } from '../jobs/index.js';
import { loadStages as loadStageFiles } from '../stages/index.js';
import { parsePermissions } from '../workflow/index.js';
import { createAgentSetup } from './agent-setup.js';
import { createNotifier } from './notifier-setup.js';
import { buildServer } from './build-server.js';

/** @import { StageDefinition } from '../stages/index.js' */

/** Where the provider sends people back to after sign-in (registered with the provider). */
const CALLBACK_PATH = '/auth/callback';

/**
 * @typedef {object} AppDeps
 * @property {import('../config/index.js').Config} config Validated configuration.
 * @property {import('pino').Logger} logger Shared logger.
 * @property {(dir: string) => Promise<ReadonlyArray<StageDefinition>>} [loadStages] Stage loader
 *   (defaults to reading `config.stagesDir` from disk).
 * @property {import('pg').Pool} [pool] Database pool to use instead of one built from config
 *   (the caller then owns closing it).
 * @property {import('../content/index.js').ContentStore} [contentStore] Content store to use
 *   instead of one built from config.
 */

/**
 * Load and validate the stage configuration, logging the details when it is invalid.
 * @param {AppDeps} deps Dependencies.
 * @returns {Promise<ReadonlyArray<StageDefinition>>} Validated stages.
 * @throws {StageConfigError} When the configuration is invalid.
 */
async function loadValidatedStages({ config, logger, loadStages = loadStageFiles }) {
  try {
    const stages = await loadStages(config.stagesDir);
    logger.info(
      { stages: stages.length, stagesDir: config.stagesDir },
      'stage configuration loaded',
    );
    return stages;
  } catch (error) {
    if (error instanceof StageConfigError) {
      logger.fatal({ err: error, issues: error.issues }, 'invalid stage configuration');
    }
    throw error;
  }
}

/**
 * The built web app's directory, when it holds an index.html; otherwise none, with a warning
 * (the API still runs, for example in tests or before `npm run build:web`).
 * @param {string} dir Configured directory.
 * @param {import('pino').Logger} logger Logger.
 * @returns {Promise<string | undefined>} Its absolute path, or undefined.
 */
async function findWebApp(dir, logger) {
  const root = resolve(dir);
  try {
    await access(join(root, 'index.html'));
    return root;
  } catch {
    logger.warn({ webDistDir: dir }, 'web app not built; /app/ is not served');
    return undefined;
  }
}

/**
 * Load the permission matrix and check it against the stages.
 * @param {string} file Permission matrix file.
 * @param {ReadonlyArray<StageDefinition>} stages Loaded stages.
 * @returns {Promise<import('../workflow/index.js').PermissionMatrix>} The matrix.
 * @throws {ConfigError} When it cannot be read or is invalid.
 */
async function loadPermissions(file, stages) {
  /** @type {string} */
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new ConfigError(`Permission matrix ${file} cannot be read`, { cause: error });
  }
  return parsePermissions(
    text,
    stages.map((stage) => stage.key),
  );
}

/**
 * The data policy the workflow enforces (ADR 0009): with synthetic data and the external model
 * switched on, every new request needs the person's confirmation. It follows the switch, not
 * whether the key is usable, so it never depends on the secret's value.
 * @param {import('../config/index.js').Config} config Configuration.
 * @returns {import('../initiatives/index.js').DataPolicy} The policy.
 */
export function dataPolicyOf(config) {
  return Object.freeze({
    dataClass: config.dataClass,
    confirmationRequired: config.dataClass === 'synthetic' && config.ai.allowExternalModel,
  });
}

/**
 * Prepare everything the service needs, in order, failing fast: stage config and permission
 * matrix, database
 * connection and migrations (applied before the server listens), the session clean-up job,
 * content store, the agent
 * runtime (models, routing, templates), workflow service and the job worker. Closing the server
 * stops the worker and closes the pool.
 * @param {AppDeps} deps Dependencies.
 * @returns {Promise<import('./build-server.js').AppServer>} Configured Fastify instance (not listening).
 * @throws {StageConfigError} When the stage configuration is invalid; the details are logged first.
 * @throws {import('../errors/index.js').MigrationError} When migrations cannot be applied.
 * @throws {ConfigError} When the permission matrix or the agent configuration is invalid.
 */
export async function createApp(deps) {
  const { config, logger } = deps;
  const stages = await loadValidatedStages(deps);
  const permissions = await loadPermissions(config.permissionsFile, stages);
  const ownsPool = deps.pool === undefined;
  const pool = deps.pool ?? createPool(config.database, { logger });
  const contentStore = deps.contentStore ?? createContentStore(config.content);
  /** @type {import('./agent-setup.js').AgentSetup} */
  let agents;
  try {
    await migrate(pool, { logger });
    await scheduleAuthCleanup(pool, { intervalMs: config.auth.cleanupIntervalMs });
    agents = await createAgentSetup({ config, stages, pool, contentStore, logger });
  } catch (error) {
    if (ownsPool) {
      await pool.end();
    }
    throw error;
  }
  const dataPolicy = dataPolicyOf(config);
  const workflow = createWorkflowService({
    pool,
    stages,
    contentStore,
    separationOfDuties: config.separationOfDuties,
    permissions,
    dataPolicy,
    publicBaseUrl: config.auth.publicBaseUrl,
  });
  const lifetimes = { idleMs: config.auth.sessionIdleMs, maxMs: config.auth.sessionMaxMs };
  const auth = createAuthService({ pool, lifetimes });
  const provider = config.auth.oidc;
  const oidc =
    provider === undefined
      ? undefined
      : createOidcClient({
          issuer: provider.issuer,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret,
          redirectUri: `${config.auth.publicBaseUrl}${CALLBACK_PATH}`,
          postLogoutRedirectUri: `${config.auth.publicBaseUrl}/`,
          logoutUrl: provider.logoutUrl,
        });
  const worker = createJobWorker({
    pool,
    handlers: {
      log: createLogHandler(logger),
      [AGENT_RUN_JOB_TYPE]: agents.handler,
      [NOTIFY_JOB_TYPE]: createNotifyHandler(createNotifier(config.notifications, logger), {
        logger,
        recordFailure: createNotificationFailureRecorder({ pool, stages, contentStore }),
      }),
      [AUTH_CLEANUP_JOB_TYPE]: createAuthCleanupHandler({
        pool,
        lifetimes,
        intervalMs: config.auth.cleanupIntervalMs,
        logger,
      }),
    },
    settings: config.worker,
    logger,
  });
  const app = buildServer({
    config,
    logger,
    stages,
    readiness: () => pingDatabase(pool),
    workflow,
    auth,
    oidc,
    webRoot: await findWebApp(config.webDistDir, logger),
    platformInfo: {
      dataClass: dataPolicy.dataClass,
      externalModel: agents.externalModelActive,
      dataConfirmationRequired: dataPolicy.confirmationRequired,
    },
  });
  if (config.worker.enabled) {
    worker.start();
  }
  app.addHook('onClose', async () => {
    await worker.stop();
    if (ownsPool) {
      await pool.end();
    }
  });
  return app;
}
