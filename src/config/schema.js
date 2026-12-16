// @ts-check
import { z } from 'zod';
import { DEFAULT_ROLE_GROUP_MAP } from '../auth/roles.js';
import { SEPARATION_OF_DUTIES_MODES } from '../workflow/decision-rights.js';

/** Allowed NODE_ENV values. */
export const NODE_ENVS = /** @type {const} */ (['development', 'test', 'production']);
/** Allowed PLATFORM_ENV values. */
export const PLATFORM_ENVS = /** @type {const} */ ([
  'local',
  'test',
  'platform-dev',
  'platform-prod',
]);
/** Platform environments where the workflow API and dev auth may be switched on. */
export const UNDEPLOYED_PLATFORM_ENVS = /** @type {const} */ (['local', 'test']);
/** Platform environments running in AWS, where the database connection must use TLS. */
const DEPLOYED_PLATFORM_ENVS = /** @type {readonly string[]} */ (['platform-dev', 'platform-prod']);
/** Allowed LOG_LEVEL values (pino levels plus silent). */
export const LOG_LEVELS = /** @type {const} */ ([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);
/**
 * What data an environment may hold (ADR 0009): `synthetic` (written for this project, no client,
 * company or personal data) or `live`.
 */
export const DATA_CLASSES = /** @type {const} */ (['synthetic', 'live']);
/** Where notifications go: the log, or a Teams channel (core-design section 8). */
export const NOTIFIERS = /** @type {const} */ (['log', 'teams']);
/** Where artifact content is stored. */
export const CONTENT_STORE_TYPES = /** @type {const} */ (['local', 's3']);
/**
 * How API callers are identified: nobody, a dev-only header pair (with the dev sign-in), or
 * sign-in through an OpenID Connect provider (ADR 0007).
 */
export const AUTH_MODES = /** @type {const} */ (['none', 'dev-headers', 'oidc']);

const DEFAULT_PORT = 8080;
const DEFAULT_DATABASE_PORT = 5432;
const DEFAULT_POOL_MAX = 10;
/** Stage configuration directory, relative to the working directory (the repo root or /app). */
const DEFAULT_STAGES_DIR = 'config/stages';
const DEFAULT_PERMISSIONS_FILE = 'config/permissions.yaml';
const DEFAULT_WEB_DIST_DIR = 'web/dist';
const DEFAULT_CONTENT_DIR = 'data/content';
const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_BACKOFF_BASE_MS = 5000;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_LEASE_MS = 300_000;
const DEFAULT_MODEL_TIMEOUT_MS = 120_000;
const DEFAULT_MODEL_MAX_RETRIES = 2;
/** Models catalogue (prices and context sizes), relative to the working directory. */
const DEFAULT_MODELS_FILE = 'config/models.yaml';
/** Routing configuration, relative to the working directory. */
const DEFAULT_ROUTING_FILE = 'config/routing.yaml';
/** Versioned prompt templates and rubrics, relative to the working directory. */
const DEFAULT_TEMPLATES_DIR = 'config/templates';
/** Organisation context for the agents (region, regulations), relative to the working directory. */
const DEFAULT_CONTEXT_FILE = 'config/context.yaml';
const DEFAULT_SESSION_IDLE_MINUTES = 120;
const DEFAULT_SESSION_MAX_HOURS = 12;
const DEFAULT_AUTH_CLEANUP_INTERVAL_MS = 3_600_000;
const MINUTES_PER_HOUR = 60;
const MIN_PORT = 1;
const MAX_PORT = 65535;

const port = z.coerce.number().int().min(MIN_PORT).max(MAX_PORT);
const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().nonnegative();
/**
 * An origin (scheme, host, optional port), with no path, query or fragment, normalised.
 */
const origin = z
  .url({ protocol: /^https?$/ })
  .refine((value) => {
    const url = new URL(value);
    return url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '';
  }, 'must be an origin such as https://dev.example.com, with no path')
  .transform((value) => new URL(value).origin);
const ROLE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const MAX_GROUP_NAME = 255;
/** Group name → platform role, as a JSON object, e.g. `{"Product Owners":"product-owner"}`. */
const roleGroupMap = z
  .string()
  .transform((value, ctx) => {
    try {
      return JSON.parse(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be a JSON object of group name to role' });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string().min(1).max(MAX_GROUP_NAME), z.string().regex(ROLE_NAME)));
/** Only the exact strings `true` and `false`, so a typo never silently means "off". */
const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

const baseSchema = z.object({
  NODE_ENV: z.enum(NODE_ENVS),
  PORT: port.default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  APP_VERSION: z.string().min(1),
  PLATFORM_ENV: z.enum(PLATFORM_ENVS),
  STAGES_DIR: z.string().min(1).default(DEFAULT_STAGES_DIR),
  PERMISSIONS_FILE: z.string().min(1).default(DEFAULT_PERMISSIONS_FILE),
  WEB_DIST_DIR: z.string().min(1).default(DEFAULT_WEB_DIST_DIR),
  DATABASE_HOST: z.string().min(1),
  DATABASE_PORT: port.default(DEFAULT_DATABASE_PORT),
  DATABASE_NAME: z.string().min(1),
  DATABASE_USER: z.string().min(1),
  DATABASE_PASSWORD: z.string().min(1),
  DATABASE_SSL: booleanFlag.default(true),
  DATABASE_POOL_MAX: positiveInt.default(DEFAULT_POOL_MAX),
  CONTENT_STORE: z.enum(CONTENT_STORE_TYPES).default('local'),
  CONTENT_DIR: z.string().min(1).default(DEFAULT_CONTENT_DIR),
  CONTENT_BUCKET: z.string().min(1).optional(),
  WORKFLOW_API_ENABLED: booleanFlag.default(false),
  AUTH_MODE: z.enum(AUTH_MODES).default('none'),
  // Where people reach the service; state-changing requests must come from this origin.
  PUBLIC_BASE_URL: origin.optional(),
  SESSION_IDLE_TIMEOUT_MINUTES: positiveInt.default(DEFAULT_SESSION_IDLE_MINUTES),
  SESSION_MAX_AGE_HOURS: positiveInt.default(DEFAULT_SESSION_MAX_HOURS),
  AUTH_CLEANUP_INTERVAL_MS: positiveInt.default(DEFAULT_AUTH_CLEANUP_INTERVAL_MS),
  // Load balancers in front of the service; the rate limit keys on the address they report.
  TRUST_PROXY_HOPS: nonNegativeInt.default(0),
  OIDC_ISSUER: z.url({ protocol: /^https$/ }).optional(),
  OIDC_CLIENT_ID: z.string().min(1).optional(),
  OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  OIDC_GROUPS_CLAIM: z.string().min(1).default('cognito:groups'),
  ROLE_GROUP_MAP: roleGroupMap.default(DEFAULT_ROLE_GROUP_MAP),
  // A full sign-out URL, for providers without a standard end_session_endpoint (Cognito).
  OIDC_LOGOUT_URL: z.url({ protocol: /^https$/ }).optional(),
  // Off for now (owner's decision, ADR 0006): anyone with a gate's role may decide it.
  SEPARATION_OF_DUTIES: z.enum(SEPARATION_OF_DUTIES_MODES).default('off'),
  WORKER_ENABLED: booleanFlag.default(true),
  WORKER_POLL_INTERVAL_MS: positiveInt.default(DEFAULT_POLL_INTERVAL_MS),
  WORKER_BACKOFF_BASE_MS: positiveInt.default(DEFAULT_BACKOFF_BASE_MS),
  WORKER_MAX_ATTEMPTS: positiveInt.default(DEFAULT_MAX_ATTEMPTS),
  WORKER_LEASE_MS: positiveInt.default(DEFAULT_LEASE_MS),
  DATA_CLASS: z.enum(DATA_CLASSES).default('synthetic'),
  NOTIFIER: z.enum(NOTIFIERS).default('log'),
  // A secret: the Teams workflow's webhook URL. Not validated here, so a placeholder value only
  // means the log notifier (with a warning) rather than a service that won't start.
  TEAMS_WEBHOOK_URL: z.string().trim().min(1).optional(),
  // Off by default: security has not signed off sending company data to an external model.
  ALLOW_EXTERNAL_MODEL: booleanFlag.default(false),
  // Trimmed: a key read from a file (file:// or Get-Content) usually ends in a newline.
  ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
  BRIEF_MODEL: z.string().min(1),
  MODEL_TIMEOUT_MS: positiveInt.default(DEFAULT_MODEL_TIMEOUT_MS),
  MODEL_MAX_RETRIES: nonNegativeInt.default(DEFAULT_MODEL_MAX_RETRIES),
  MODELS_FILE: z.string().min(1).default(DEFAULT_MODELS_FILE),
  ROUTING_FILE: z.string().min(1).default(DEFAULT_ROUTING_FILE),
  TEMPLATES_DIR: z.string().min(1).default(DEFAULT_TEMPLATES_DIR),
  CONTEXT_FILE: z.string().min(1).default(DEFAULT_CONTEXT_FILE),
});

/**
 * Rules that span variables. The workflow API and dev auth have no SSO behind them, so they are
 * refused anywhere the service is deployed (the dev load balancer is public).
 * @param {z.infer<typeof baseSchema>} env Parsed environment.
 * @param {z.core.$RefinementCtx} ctx Zod refinement context.
 * @returns {void}
 */
function checkCombinations(env, ctx) {
  // Two independent signals must both say "not deployed": the platform environment, and a
  // non-production runtime (the image always runs with NODE_ENV=production).
  const undeployed =
    /** @type {readonly string[]} */ (UNDEPLOYED_PLATFORM_ENVS).includes(env.PLATFORM_ENV) &&
    env.NODE_ENV !== 'production';
  if (env.WORKFLOW_API_ENABLED && !undeployed && env.AUTH_MODE !== 'oidc') {
    ctx.addIssue({
      code: 'custom',
      path: ['WORKFLOW_API_ENABLED'],
      message: 'can be true in a deployed environment only with AUTH_MODE=oidc',
    });
  }
  checkOidcSettings(env, ctx);
  if (env.AUTH_MODE === 'dev-headers' && !undeployed) {
    ctx.addIssue({
      code: 'custom',
      path: ['AUTH_MODE'],
      message:
        'dev-headers is allowed only when PLATFORM_ENV is local or test and NODE_ENV is not production',
    });
  }
  checkSessionSettings(env, ctx);
  if (!env.DATABASE_SSL && DEPLOYED_PLATFORM_ENVS.includes(env.PLATFORM_ENV)) {
    ctx.addIssue({
      code: 'custom',
      path: ['DATABASE_SSL'],
      message: 'must be true in a deployed environment',
    });
  }
  checkExternalModel(env, ctx);
  if (env.CONTENT_STORE === 's3' && env.CONTENT_BUCKET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['CONTENT_BUCKET'],
      message: 'is required when CONTENT_STORE is s3',
    });
  }
}

/** Settings sign-in through an OpenID Connect provider can't run without. */
const OIDC_REQUIRED = /** @type {const} */ ([
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'PUBLIC_BASE_URL',
]);

/**
 * With `AUTH_MODE=oidc`, the provider, the client and the platform's own URL are required.
 * @param {z.infer<typeof baseSchema>} env Parsed environment.
 * @param {z.core.$RefinementCtx} ctx Zod refinement context.
 * @returns {void}
 */
function checkOidcSettings(env, ctx) {
  if (env.AUTH_MODE !== 'oidc') {
    return;
  }
  for (const name of OIDC_REQUIRED) {
    if (env[name] === undefined) {
      ctx.addIssue({ code: 'custom', path: [name], message: 'is required when AUTH_MODE is oidc' });
    }
  }
}

/**
 * Session cookies are `Secure`, so a deployed service must be reached over HTTPS; and the idle
 * timeout can't outlast the session itself.
 * @param {z.infer<typeof baseSchema>} env Parsed environment.
 * @param {z.core.$RefinementCtx} ctx Zod refinement context.
 * @returns {void}
 */
function checkSessionSettings(env, ctx) {
  const deployed = DEPLOYED_PLATFORM_ENVS.includes(env.PLATFORM_ENV);
  if (deployed && env.PUBLIC_BASE_URL !== undefined && !env.PUBLIC_BASE_URL.startsWith('https:')) {
    ctx.addIssue({
      code: 'custom',
      path: ['PUBLIC_BASE_URL'],
      message: 'must be https in a deployed environment',
    });
  }
  if (env.SESSION_IDLE_TIMEOUT_MINUTES > env.SESSION_MAX_AGE_HOURS * MINUTES_PER_HOUR) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_IDLE_TIMEOUT_MINUTES'],
      message: 'must not exceed SESSION_MAX_AGE_HOURS',
    });
  }
}

/**
 * Whether the external model may be switched on (ADR 0009): anywhere outside AWS, or on
 * platform dev while it holds synthetic data only. Never where data may be live, so never in
 * prod, whatever `NODE_ENV` is.
 * @param {{ PLATFORM_ENV: string, DATA_CLASS: string }} env Parsed environment.
 * @returns {boolean} Whether `ALLOW_EXTERNAL_MODEL=true` is allowed.
 */
export function externalModelAllowed(env) {
  if (env.DATA_CLASS !== 'synthetic') {
    return false;
  }
  return (
    /** @type {readonly string[]} */ (UNDEPLOYED_PLATFORM_ENVS).includes(env.PLATFORM_ENV) ||
    env.PLATFORM_ENV === 'platform-dev'
  );
}

/**
 * Platform dev never holds live data, and the external model is allowed only where
 * `externalModelAllowed` says so; it needs an API key wherever it is on.
 * @param {z.infer<typeof baseSchema>} env Parsed environment.
 * @param {z.core.$RefinementCtx} ctx Zod refinement context.
 * @returns {void}
 */
function checkExternalModel(env, ctx) {
  if (env.PLATFORM_ENV === 'platform-dev' && env.DATA_CLASS !== 'synthetic') {
    ctx.addIssue({
      code: 'custom',
      path: ['DATA_CLASS'],
      message: 'must be synthetic on platform-dev',
    });
  }
  if (!env.ALLOW_EXTERNAL_MODEL) {
    return;
  }
  if (!externalModelAllowed(env)) {
    ctx.addIssue({
      code: 'custom',
      path: ['ALLOW_EXTERNAL_MODEL'],
      message:
        'can be true only when DATA_CLASS is synthetic and PLATFORM_ENV is local, test or platform-dev',
    });
  }
  if (env.ANTHROPIC_API_KEY === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['ANTHROPIC_API_KEY'],
      message: 'is required when ALLOW_EXTERNAL_MODEL is true',
    });
  }
}

/** Zod schema for the process environment variables the platform reads. */
export const envSchema = baseSchema.superRefine(checkCombinations);
