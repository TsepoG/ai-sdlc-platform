// @ts-check
import { join } from 'node:path';
import { buildServer } from '../../src/server/index.js';
import { createLogger } from '../../src/logger/index.js';

/** The repository's real stage configuration. */
export const REAL_STAGES_DIR = join(import.meta.dirname, '../../config/stages');

/** @type {import('../../src/config/index.js').Config} */
export const testConfig = {
  nodeEnv: 'test',
  port: 8080,
  logLevel: 'info',
  appVersion: '9.9.9-test',
  platformEnv: 'local',
  stagesDir: REAL_STAGES_DIR,
  permissionsFile: join(import.meta.dirname, '../../config/permissions.yaml'),
  webDistDir: join(import.meta.dirname, 'no-web-app'),
  database: {
    host: 'localhost',
    port: 5432,
    name: 'unused',
    user: 'unused',
    password: 'unused-placeholder',
    ssl: false,
    poolMax: 1,
  },
  content: { type: 'local', dir: 'unused', bucket: undefined },
  workflowApiEnabled: false,
  authMode: 'none',
  auth: {
    publicBaseUrl: 'http://localhost:8080',
    sessionIdleMs: 7_200_000,
    sessionMaxMs: 43_200_000,
    cleanupIntervalMs: 3_600_000,
    trustProxyHops: 0,
    oidc: undefined,
  },
  separationOfDuties: 'off',
  dataClass: 'synthetic',
  notifications: { notifier: 'log', teamsWebhookUrl: undefined },
  worker: {
    enabled: false,
    pollIntervalMs: 1000,
    backoffBaseMs: 1000,
    maxAttempts: 5,
    leaseMs: 60000,
  },
  ai: {
    allowExternalModel: false,
    anthropicApiKey: undefined,
    briefModel: 'brief-model-test',
    timeoutMs: 1000,
    maxRetries: 0,
    modelsFile: join(import.meta.dirname, '../../config/models.yaml'),
    routingFile: join(import.meta.dirname, '../../config/routing.yaml'),
    templatesDir: join(import.meta.dirname, '../../config/templates'),
    contextFile: join(import.meta.dirname, '../../config/context.yaml'),
  },
};

/**
 * Create a logger whose lines are captured in memory.
 * @returns {{ logger: import('pino').Logger, lines: () => Record<string, unknown>[] }}
 *   The logger and a reader for what it logged.
 */
export function captureLogger() {
  /** @type {string[]} */
  const chunks = [];
  const logger = createLogger({
    level: 'info',
    version: testConfig.appVersion,
    env: testConfig.platformEnv,
    destination: { write: (chunk) => void chunks.push(chunk) },
  });
  return { logger, lines: () => chunks.map((chunk) => JSON.parse(chunk)) };
}

/**
 * Build a server whose log lines are captured in memory.
 * @param {object} [options] Overrides.
 * @param {ReadonlyArray<import('../../src/stages/index.js').StageDefinition>} [options.stages] Stages to serve (default none).
 * @param {() => Promise<boolean>} [options.readiness] Readiness check (default: ready).
 * @param {Partial<import('../../src/config/index.js').Config>} [options.config] Config overrides.
 * @param {import('../../src/initiatives/index.js').WorkflowService} [options.workflow] Workflow service.
 * @param {import('../../src/auth/index.js').AuthService} [options.auth] Sign-in service.
 * @param {import('../../src/auth/index.js').OidcClient} [options.oidc] OpenID Connect client.
 * @param {string} [options.webRoot] Built web app to serve under /app/.
 * @param {import('../../src/server/routes/platform-info.js').PlatformInfo} [options.platformInfo]
 *   Data class and model facts.
 * @returns {{ app: import('../../src/server/index.js').AppServer, lines: () => Record<string, unknown>[] }}
 *   The app and a reader for what it logged.
 */
export function buildTestServer({
  stages = [],
  readiness = async () => true,
  config = {},
  workflow,
  auth,
  oidc,
  webRoot,
  platformInfo,
} = {}) {
  const { logger, lines } = captureLogger();
  const app = buildServer({
    config: { ...testConfig, ...config },
    logger,
    stages,
    readiness,
    workflow,
    auth,
    oidc,
    webRoot,
    platformInfo,
  });
  return { app, lines };
}
