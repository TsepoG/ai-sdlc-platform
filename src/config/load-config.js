// @ts-check
import { ConfigError } from '../errors/index.js';
import { envSchema } from './schema.js';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

/**
 * @typedef {object} DatabaseConfig
 * @property {string} host Database host.
 * @property {number} port Database port.
 * @property {string} name Database name.
 * @property {string} user Database user.
 * @property {string} password Database password; never log it.
 * @property {boolean} ssl Whether to use TLS; when on, the server certificate is always verified.
 * @property {number} poolMax Maximum pooled connections.
 */

/**
 * @typedef {object} ContentConfig
 * @property {'local' | 's3'} type Which content store to use.
 * @property {string} dir Directory for the local store.
 * @property {string | undefined} bucket S3 bucket for the s3 store.
 */

/**
 * @typedef {object} WorkerConfig
 * @property {boolean} enabled Whether this process runs the job worker.
 * @property {number} pollIntervalMs Pause between polls when no job is ready.
 * @property {number} backoffBaseMs First retry delay; doubles on each attempt.
 * @property {number} maxAttempts Attempts before a job is marked failed.
 * @property {number} leaseMs How long a claimed job may run before another worker may reclaim it.
 */

/** @typedef {'none' | 'dev-headers' | 'oidc'} AuthMode How API callers are identified. */

/**
 * @typedef {object} AuthConfig
 * @property {string} publicBaseUrl Origin people reach the service at (state-changing requests
 *   must come from it); defaults to `http://localhost:<PORT>` when unset.
 * @property {number} sessionIdleMs A session unused for this long ends.
 * @property {number} sessionMaxMs A session ends this long after sign-in.
 * @property {number} cleanupIntervalMs Time between clean-ups of expired sessions.
 * @property {number} trustProxyHops Proxies in front of the service (the ALB in AWS).
 * @property {OidcConfig | undefined} oidc OpenID Connect provider settings (`AUTH_MODE=oidc`).
 */

/**
 * @typedef {object} OidcConfig
 * @property {string} issuer Provider issuer URL.
 * @property {string} clientId App client ID.
 * @property {string} clientSecret App client secret; never log it.
 * @property {string} groupsClaim ID token claim that lists the person's groups.
 * @property {Readonly<Record<string, string>>} roleGroupMap Group name → platform role.
 * @property {string | undefined} logoutUrl Full provider sign-out URL, when it has no standard one.
 */

/**
 * @typedef {object} AiConfig
 * @property {boolean} allowExternalModel Whether any non-stub model provider may be called.
 * @property {string | undefined} anthropicApiKey Anthropic API key; never log it.
 * @property {string} briefModel Model ID for the Brief stage, substituted into routing.
 * @property {number} timeoutMs Per-request model timeout.
 * @property {number} maxRetries Retries the vendor SDK makes for retryable errors.
 * @property {string} modelsFile Models catalogue (prices, context sizes).
 * @property {string} routingFile Routing configuration.
 * @property {string} templatesDir Versioned prompt templates and rubrics.
 * @property {string} contextFile Organisation context for the agents (region, regulations).
 */

/**
 * @typedef {object} NotificationConfig
 * @property {'log' | 'teams'} notifier Where notifications go.
 * @property {string | undefined} teamsWebhookUrl Teams workflow webhook URL; a secret, never logged.
 */

/**
 * @typedef {object} Config
 * @property {'development' | 'test' | 'production'} nodeEnv Runtime mode.
 * @property {number} port HTTP listen port.
 * @property {'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'} logLevel Minimum log level.
 * @property {string} appVersion Version reported by /health.
 * @property {'local' | 'test' | 'platform-dev' | 'platform-prod'} platformEnv Platform environment this process runs in.
 * @property {string} stagesDir Directory holding the stage configuration files.
 * @property {string} permissionsFile The permission matrix: who may do what in the workflow.
 * @property {string} webDistDir The built web app, served under /app/ when it holds index.html.
 * @property {DatabaseConfig} database PostgreSQL connection settings.
 * @property {ContentConfig} content Artifact content store settings.
 * @property {boolean} workflowApiEnabled Whether the workflow routes are registered (local/test only).
 * @property {AuthMode} authMode How callers are identified (dev headers local/test only; oidc
 *   through the configured provider).
 * @property {AuthConfig} auth Sign-in and session settings.
 * @property {import('../workflow/index.js').SeparationOfDutiesMode} separationOfDuties Who may not
 *   decide a gate besides people without its role: nobody, its editors, or its editors and submitter.
 * @property {WorkerConfig} worker Background job worker settings.
 * @property {'synthetic' | 'live'} dataClass What data this environment may hold (ADR 0009).
 * @property {NotificationConfig} notifications Where notifications go.
 * @property {AiConfig} ai Model provider settings.
 */

/**
 * The provider settings, when sign-in goes through one (the schema has checked they are all set).
 * @param {import('zod').infer<typeof envSchema>} env Parsed environment.
 * @returns {Readonly<OidcConfig> | undefined} Provider settings.
 */
function oidcConfig(env) {
  if (env.AUTH_MODE !== 'oidc') {
    return undefined;
  }
  return Object.freeze({
    issuer: /** @type {string} */ (env.OIDC_ISSUER),
    clientId: /** @type {string} */ (env.OIDC_CLIENT_ID),
    clientSecret: /** @type {string} */ (env.OIDC_CLIENT_SECRET),
    groupsClaim: env.OIDC_GROUPS_CLAIM,
    roleGroupMap: Object.freeze({ ...env.ROLE_GROUP_MAP }),
    logoutUrl: env.OIDC_LOGOUT_URL,
  });
}

/**
 * Validate the environment and return typed, frozen configuration. This is the only code
 * allowed to read `process.env`.
 * @param {Record<string, string | undefined>} [source] Environment to read (defaults to process.env).
 * @returns {Readonly<Config>} Validated configuration.
 * @throws {ConfigError} When any variable is missing or invalid; names the fields, never the values.
 */
export function loadConfig(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid environment configuration: ${problems}`, {
      cause: result.error,
    });
  }
  const env = result.data;
  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    appVersion: env.APP_VERSION,
    platformEnv: env.PLATFORM_ENV,
    stagesDir: env.STAGES_DIR,
    permissionsFile: env.PERMISSIONS_FILE,
    webDistDir: env.WEB_DIST_DIR,
    database: Object.freeze({
      host: env.DATABASE_HOST,
      port: env.DATABASE_PORT,
      name: env.DATABASE_NAME,
      user: env.DATABASE_USER,
      password: env.DATABASE_PASSWORD,
      ssl: env.DATABASE_SSL,
      poolMax: env.DATABASE_POOL_MAX,
    }),
    content: Object.freeze({
      type: env.CONTENT_STORE,
      dir: env.CONTENT_DIR,
      bucket: env.CONTENT_BUCKET,
    }),
    workflowApiEnabled: env.WORKFLOW_API_ENABLED,
    authMode: env.AUTH_MODE,
    auth: Object.freeze({
      publicBaseUrl: env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT}`,
      sessionIdleMs: env.SESSION_IDLE_TIMEOUT_MINUTES * MS_PER_MINUTE,
      sessionMaxMs: env.SESSION_MAX_AGE_HOURS * MS_PER_HOUR,
      cleanupIntervalMs: env.AUTH_CLEANUP_INTERVAL_MS,
      trustProxyHops: env.TRUST_PROXY_HOPS,
      oidc: oidcConfig(env),
    }),
    separationOfDuties: env.SEPARATION_OF_DUTIES,
    worker: Object.freeze({
      enabled: env.WORKER_ENABLED,
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      backoffBaseMs: env.WORKER_BACKOFF_BASE_MS,
      maxAttempts: env.WORKER_MAX_ATTEMPTS,
      leaseMs: env.WORKER_LEASE_MS,
    }),
    dataClass: env.DATA_CLASS,
    notifications: Object.freeze({
      notifier: env.NOTIFIER,
      teamsWebhookUrl: env.TEAMS_WEBHOOK_URL,
    }),
    ai: Object.freeze({
      allowExternalModel: env.ALLOW_EXTERNAL_MODEL,
      anthropicApiKey: env.ANTHROPIC_API_KEY,
      briefModel: env.BRIEF_MODEL,
      timeoutMs: env.MODEL_TIMEOUT_MS,
      maxRetries: env.MODEL_MAX_RETRIES,
      modelsFile: env.MODELS_FILE,
      routingFile: env.ROUTING_FILE,
      templatesDir: env.TEMPLATES_DIR,
      contextFile: env.CONTEXT_FILE,
    }),
  });
}
