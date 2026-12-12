// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/index.js';
import { ConfigError } from '../../src/errors/index.js';

/** Synthetic values only; the password is a test placeholder. */
const validEnv = {
  NODE_ENV: 'test',
  PORT: '3000',
  LOG_LEVEL: 'debug',
  APP_VERSION: 'abc123',
  PLATFORM_ENV: 'local',
  DATABASE_HOST: 'db.internal',
  DATABASE_PORT: '5433',
  DATABASE_NAME: 'platform',
  DATABASE_USER: 'platform_app',
  DATABASE_PASSWORD: 'test-password-placeholder',
  BRIEF_MODEL: 'brief-model-test',
};

/** A placeholder key; no real key ever appears in tests. */
const FAKE_API_KEY = 'test-anthropic-key-placeholder';

/**
 * Load config and return the thrown ConfigError.
 * @param {Record<string, string | undefined>} env Environment to load.
 * @returns {ConfigError} The error.
 */
function configErrorFor(env) {
  /** @type {unknown} */
  let caught;
  try {
    loadConfig(env);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  return /** @type {ConfigError} */ (caught);
}

describe('loadConfig', () => {
  it('returns typed configuration for a valid environment', () => {
    const config = loadConfig(validEnv);

    expect(config).toEqual({
      nodeEnv: 'test',
      port: 3000,
      logLevel: 'debug',
      appVersion: 'abc123',
      platformEnv: 'local',
      stagesDir: 'config/stages',
      permissionsFile: 'config/permissions.yaml',
      webDistDir: 'web/dist',
      database: {
        host: 'db.internal',
        port: 5433,
        name: 'platform',
        user: 'platform_app',
        password: 'test-password-placeholder',
        ssl: true,
        poolMax: 10,
      },
      content: { type: 'local', dir: 'data/content', bucket: undefined },
      workflowApiEnabled: false,
      authMode: 'none',
      auth: {
        publicBaseUrl: 'http://localhost:3000',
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
        enabled: true,
        pollIntervalMs: 1000,
        backoffBaseMs: 5000,
        maxAttempts: 5,
        leaseMs: 300000,
      },
      ai: {
        allowExternalModel: false,
        anthropicApiKey: undefined,
        briefModel: 'brief-model-test',
        timeoutMs: 120000,
        maxRetries: 2,
        modelsFile: 'config/models.yaml',
        routingFile: 'config/routing.yaml',
        templatesDir: 'config/templates',
        contextFile: 'config/context.yaml',
      },
    });
  });

  it('applies defaults for PORT and LOG_LEVEL', () => {
    const config = loadConfig({ ...validEnv, PORT: undefined, LOG_LEVEL: undefined });

    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('info');
  });

  it('defaults the database port to 5432', () => {
    expect(loadConfig({ ...validEnv, DATABASE_PORT: undefined }).database.port).toBe(5432);
  });

  it('reads the stages directory from STAGES_DIR', () => {
    expect(loadConfig({ ...validEnv, STAGES_DIR: '/srv/stages' }).stagesDir).toBe('/srv/stages');
  });

  it('reads the permission matrix file from PERMISSIONS_FILE', () => {
    expect(loadConfig({ ...validEnv, PERMISSIONS_FILE: '/srv/p.yaml' }).permissionsFile).toBe(
      '/srv/p.yaml',
    );
  });

  it('returns a deeply frozen object', () => {
    const config = loadConfig(validEnv);

    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.database)).toBe(true);
    expect(Object.isFrozen(config.worker)).toBe(true);
    expect(Object.isFrozen(config.ai)).toBe(true);
  });

  it.each([
    'NODE_ENV',
    'APP_VERSION',
    'PLATFORM_ENV',
    'DATABASE_HOST',
    'DATABASE_NAME',
    'DATABASE_USER',
    'DATABASE_PASSWORD',
    'BRIEF_MODEL',
  ])('throws ConfigError naming %s when it is missing', (key) => {
    const env = { ...validEnv, [key]: undefined };

    expect(configErrorFor(env).message).toContain(key);
  });

  it.each([
    ['PORT', 'abc'],
    ['PORT', '0'],
    ['PORT', '70000'],
    ['PORT', '80.5'],
    ['NODE_ENV', 'staging'],
    ['LOG_LEVEL', 'loud'],
    ['PLATFORM_ENV', 'prod'],
    ['APP_VERSION', ''],
    ['STAGES_DIR', ''],
    ['DATABASE_PORT', 'x'],
    ['DATABASE_SSL', 'maybe'],
    ['DATABASE_POOL_MAX', '0'],
    ['CONTENT_STORE', 'ftp'],
    ['WORKFLOW_API_ENABLED', 'yes'],
    ['AUTH_MODE', 'basic'],
    ['SEPARATION_OF_DUTIES', 'on'],
    ['WORKER_ENABLED', '1'],
    ['WORKER_POLL_INTERVAL_MS', '-1'],
    ['WORKER_MAX_ATTEMPTS', '0'],
    ['ALLOW_EXTERNAL_MODEL', 'yes'],
    ['MODEL_TIMEOUT_MS', '0'],
    ['MODEL_MAX_RETRIES', '-1'],
    ['ANTHROPIC_API_KEY', ''],
  ])('throws ConfigError for invalid %s=%s', (key, value) => {
    expect(configErrorFor({ ...validEnv, [key]: value }).message).toContain(key);
  });

  it('never echoes a value, including the database password', () => {
    const error = configErrorFor({ ...validEnv, PORT: 'super-secret-value', DATABASE_HOST: '' });

    expect(error.cause).toBeDefined();
    expect(error.message).toContain('PORT');
    expect(error.message).not.toContain('super-secret-value');
    expect(error.message).not.toContain(validEnv.DATABASE_PASSWORD);
  });

  it('turns database TLS off only when DATABASE_SSL is false', () => {
    expect(loadConfig({ ...validEnv, DATABASE_SSL: 'false' }).database.ssl).toBe(false);
    expect(loadConfig({ ...validEnv, DATABASE_SSL: 'true' }).database.ssl).toBe(true);
  });

  describe('content store', () => {
    it('uses the S3 bucket when CONTENT_STORE is s3', () => {
      const config = loadConfig({ ...validEnv, CONTENT_STORE: 's3', CONTENT_BUCKET: 'artifacts' });

      expect(config.content).toEqual({ type: 's3', dir: 'data/content', bucket: 'artifacts' });
    });

    it('requires CONTENT_BUCKET when CONTENT_STORE is s3', () => {
      expect(configErrorFor({ ...validEnv, CONTENT_STORE: 's3' }).message).toContain(
        'CONTENT_BUCKET',
      );
    });

    it('reads the local directory from CONTENT_DIR', () => {
      expect(loadConfig({ ...validEnv, CONTENT_DIR: 'srv/content' }).content.dir).toBe(
        'srv/content',
      );
    });
  });

  describe('separation of duties', () => {
    it.each(['off', 'editors', 'editors-and-submitters'])('accepts %s', (mode) => {
      expect(loadConfig({ ...validEnv, SEPARATION_OF_DUTIES: mode }).separationOfDuties).toBe(mode);
    });
  });

  describe('workflow API and dev auth', () => {
    it.each(['local', 'test'])('can be enabled when PLATFORM_ENV is %s', (platformEnv) => {
      const config = loadConfig({
        ...validEnv,
        PLATFORM_ENV: platformEnv,
        WORKFLOW_API_ENABLED: 'true',
        AUTH_MODE: 'dev-headers',
      });

      expect(config.workflowApiEnabled).toBe(true);
      expect(config.authMode).toBe('dev-headers');
    });

    it.each(['platform-dev', 'platform-prod'])(
      'refuses WORKFLOW_API_ENABLED in %s',
      (platformEnv) => {
        const error = configErrorFor({
          ...validEnv,
          PLATFORM_ENV: platformEnv,
          WORKFLOW_API_ENABLED: 'true',
        });

        expect(error.message).toContain('WORKFLOW_API_ENABLED');
      },
    );

    it.each(['platform-dev', 'platform-prod'])('refuses dev-headers auth in %s', (platformEnv) => {
      const error = configErrorFor({
        ...validEnv,
        PLATFORM_ENV: platformEnv,
        AUTH_MODE: 'dev-headers',
      });

      expect(error.message).toContain('AUTH_MODE');
    });

    it.each([
      ['WORKFLOW_API_ENABLED', { WORKFLOW_API_ENABLED: 'true' }],
      ['AUTH_MODE', { AUTH_MODE: 'dev-headers' }],
    ])('refuses %s when NODE_ENV is production, whatever PLATFORM_ENV says', (key, extra) => {
      const error = configErrorFor({
        ...validEnv,
        NODE_ENV: 'production',
        PLATFORM_ENV: 'test',
        ...extra,
      });

      expect(error.message).toContain(key);
    });

    it.each(['platform-dev', 'platform-prod'])(
      'refuses DATABASE_SSL=false in %s',
      (platformEnv) => {
        const error = configErrorFor({
          ...validEnv,
          PLATFORM_ENV: platformEnv,
          DATABASE_SSL: 'false',
        });

        expect(error.message).toContain('DATABASE_SSL');
      },
    );

    it('allows the defaults in a deployed environment', () => {
      expect(loadConfig({ ...validEnv, PLATFORM_ENV: 'platform-prod' }).workflowApiEnabled).toBe(
        false,
      );
    });
  });

  describe('OpenID Connect sign-in', () => {
    const oidcEnv = {
      ...validEnv,
      NODE_ENV: 'production',
      PLATFORM_ENV: 'platform-dev',
      DATABASE_SSL: 'true',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_SYNTHETIC',
      OIDC_CLIENT_ID: 'client-id',
      OIDC_CLIENT_SECRET: 'client-secret-placeholder',
      PUBLIC_BASE_URL: 'https://dev.example.com',
    };

    it('allows the workflow API in a deployed environment only with AUTH_MODE=oidc', () => {
      expect(loadConfig({ ...oidcEnv, WORKFLOW_API_ENABLED: 'true' }).workflowApiEnabled).toBe(
        true,
      );
      expect(
        configErrorFor({ ...oidcEnv, AUTH_MODE: 'none', WORKFLOW_API_ENABLED: 'true' }).message,
      ).toContain(
        'WORKFLOW_API_ENABLED: can be true in a deployed environment only with AUTH_MODE=oidc',
      );
    });

    it('reads the provider settings with Cognito-shaped defaults', () => {
      expect(loadConfig(oidcEnv).auth.oidc).toEqual({
        issuer: oidcEnv.OIDC_ISSUER,
        clientId: 'client-id',
        clientSecret: 'client-secret-placeholder',
        groupsClaim: 'cognito:groups',
        roleGroupMap: {
          requester: 'requester',
          contributor: 'contributor',
          'product-owner': 'product-owner',
          auditor: 'auditor',
          'platform-admin': 'platform-admin',
        },
        logoutUrl: undefined,
      });
    });

    it('swaps to another provider with configuration only', () => {
      const config = loadConfig({
        ...oidcEnv,
        OIDC_ISSUER: 'https://login.other-idp.example/oauth2/default',
        OIDC_GROUPS_CLAIM: 'groups',
        ROLE_GROUP_MAP: '{"Platform Product Owners":"product-owner"}',
      });

      expect(config.auth.oidc).toMatchObject({
        issuer: 'https://login.other-idp.example/oauth2/default',
        groupsClaim: 'groups',
        roleGroupMap: { 'Platform Product Owners': 'product-owner' },
      });
    });

    it.each(['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'PUBLIC_BASE_URL'])(
      'requires %s with AUTH_MODE=oidc',
      (name) => {
        expect(configErrorFor({ ...oidcEnv, [name]: undefined }).message).toContain(
          `${name}: is required when AUTH_MODE is oidc`,
        );
      },
    );

    it('refuses an issuer that is not https', () => {
      expect(configErrorFor({ ...oidcEnv, OIDC_ISSUER: 'http://idp.example' }).message).toContain(
        'OIDC_ISSUER',
      );
    });

    it.each([
      ['not JSON', 'product-owner=product-owner'],
      ['a role that is not a role name', '{"Owners":"Product Owner"}'],
      ['a list', '["product-owner"]'],
    ])('refuses a ROLE_GROUP_MAP that is %s', (_label, value) => {
      expect(configErrorFor({ ...oidcEnv, ROLE_GROUP_MAP: value }).message).toContain(
        'ROLE_GROUP_MAP',
      );
    });

    it('never echoes the client secret', () => {
      const error = configErrorFor({ ...oidcEnv, OIDC_ISSUER: undefined });

      expect(error.message).not.toContain('client-secret-placeholder');
    });

    it('reads the number of proxies to trust', () => {
      expect(loadConfig({ ...oidcEnv, TRUST_PROXY_HOPS: '1' }).auth.trustProxyHops).toBe(1);
    });
  });

  describe('sign-in and sessions', () => {
    const deployed = {
      ...validEnv,
      NODE_ENV: 'production',
      PLATFORM_ENV: 'platform-dev',
      DATABASE_SSL: 'true',
    };

    it('normalises PUBLIC_BASE_URL to its origin', () => {
      const config = loadConfig({ ...validEnv, PUBLIC_BASE_URL: 'https://Dev.Example.com:443/' });

      expect(config.auth.publicBaseUrl).toBe('https://dev.example.com');
    });

    it('refuses a PUBLIC_BASE_URL with a path', () => {
      expect(
        configErrorFor({ ...validEnv, PUBLIC_BASE_URL: 'https://dev.example.com/app' }).message,
      ).toContain('PUBLIC_BASE_URL: must be an origin');
    });

    it('refuses a PUBLIC_BASE_URL that is not http or https', () => {
      expect(
        configErrorFor({ ...validEnv, PUBLIC_BASE_URL: 'ftp://dev.example.com' }).message,
      ).toContain('PUBLIC_BASE_URL');
    });

    it('requires https for PUBLIC_BASE_URL in a deployed environment', () => {
      expect(
        configErrorFor({ ...deployed, PUBLIC_BASE_URL: 'http://dev.example.com' }).message,
      ).toContain('PUBLIC_BASE_URL: must be https in a deployed environment');
      expect(
        loadConfig({ ...deployed, PUBLIC_BASE_URL: 'https://dev.example.com' }).auth.publicBaseUrl,
      ).toBe('https://dev.example.com');
    });

    it('reads session lifetimes in minutes and hours', () => {
      const config = loadConfig({
        ...validEnv,
        SESSION_IDLE_TIMEOUT_MINUTES: '30',
        SESSION_MAX_AGE_HOURS: '8',
        AUTH_CLEANUP_INTERVAL_MS: '600000',
      });

      expect(config.auth).toMatchObject({
        sessionIdleMs: 1_800_000,
        sessionMaxMs: 28_800_000,
        cleanupIntervalMs: 600_000,
      });
    });

    it('refuses an idle timeout longer than the session itself', () => {
      expect(
        configErrorFor({
          ...validEnv,
          SESSION_IDLE_TIMEOUT_MINUTES: '600',
          SESSION_MAX_AGE_HOURS: '2',
        }).message,
      ).toContain('SESSION_IDLE_TIMEOUT_MINUTES: must not exceed SESSION_MAX_AGE_HOURS');
    });
  });

  describe('notifications', () => {
    it('reads NOTIFIER and the Teams webhook URL', () => {
      const config = loadConfig({
        ...validEnv,
        NOTIFIER: 'teams',
        TEAMS_WEBHOOK_URL: 'https://example.com/hook',
      });

      expect(config.notifications).toEqual({
        notifier: 'teams',
        teamsWebhookUrl: 'https://example.com/hook',
      });
    });

    it('trims secrets read from files, which usually end in a newline', () => {
      const config = loadConfig({
        ...validEnv,
        TEAMS_WEBHOOK_URL: 'https://example.com/hook\n',
        ANTHROPIC_API_KEY: ' sk-ant-test-0000000000000000000000\r\n',
      });

      expect(config.notifications.teamsWebhookUrl).toBe('https://example.com/hook');
      expect(config.ai.anthropicApiKey).toBe('sk-ant-test-0000000000000000000000');
    });

    it('refuses an unknown notifier', () => {
      expect(configErrorFor({ ...validEnv, NOTIFIER: 'slack' }).message).toContain('NOTIFIER');
    });
  });

  describe('external model switch', () => {
    it('is off by default', () => {
      expect(loadConfig(validEnv).ai.allowExternalModel).toBe(false);
    });

    it.each(['local', 'test'])('can be turned on with a key when PLATFORM_ENV is %s', (env) => {
      const config = loadConfig({
        ...validEnv,
        PLATFORM_ENV: env,
        ALLOW_EXTERNAL_MODEL: 'true',
        ANTHROPIC_API_KEY: FAKE_API_KEY,
      });

      expect(config.ai.allowExternalModel).toBe(true);
      expect(config.ai.anthropicApiKey).toBe(FAKE_API_KEY);
    });

    // Every PLATFORM_ENV × DATA_CLASS × NODE_ENV combination (ADR 0009). Platform dev with live
    // data is refused for its own reason, so it is checked separately below.
    const combinations = ['local', 'test', 'platform-dev', 'platform-prod'].flatMap((platformEnv) =>
      ['synthetic', 'live'].flatMap((dataClass) =>
        ['development', 'test', 'production'].map((nodeEnv) => ({
          platformEnv,
          dataClass,
          nodeEnv,
          allowed: dataClass === 'synthetic' && platformEnv !== 'platform-prod',
        })),
      ),
    );

    it.each(combinations.filter((each) => each.allowed))(
      'allows the external model in $platformEnv with $dataClass data and NODE_ENV $nodeEnv',
      ({ platformEnv, dataClass, nodeEnv }) => {
        const config = loadConfig({
          ...validEnv,
          PLATFORM_ENV: platformEnv,
          DATA_CLASS: dataClass,
          NODE_ENV: nodeEnv,
          ALLOW_EXTERNAL_MODEL: 'true',
          ANTHROPIC_API_KEY: FAKE_API_KEY,
        });

        expect(config.ai.allowExternalModel).toBe(true);
      },
    );

    it.each(combinations.filter((each) => !each.allowed))(
      'refuses the external model in $platformEnv with $dataClass data and NODE_ENV $nodeEnv',
      ({ platformEnv, dataClass, nodeEnv }) => {
        const error = configErrorFor({
          ...validEnv,
          PLATFORM_ENV: platformEnv,
          DATA_CLASS: dataClass,
          NODE_ENV: nodeEnv,
          ALLOW_EXTERNAL_MODEL: 'true',
          ANTHROPIC_API_KEY: FAKE_API_KEY,
        });

        expect(error.message).toContain('ALLOW_EXTERNAL_MODEL: can be true only when');
      },
    );

    it('defaults DATA_CLASS to synthetic', () => {
      expect(loadConfig(validEnv).dataClass).toBe('synthetic');
    });

    it('refuses live data on platform-dev', () => {
      const error = configErrorFor({
        ...validEnv,
        PLATFORM_ENV: 'platform-dev',
        DATA_CLASS: 'live',
      });

      expect(error.message).toContain('DATA_CLASS: must be synthetic on platform-dev');
    });

    it('accepts live data on platform-prod with the switch off', () => {
      const config = loadConfig({ ...validEnv, PLATFORM_ENV: 'platform-prod', DATA_CLASS: 'live' });

      expect(config.dataClass).toBe('live');
    });

    it('refuses an unknown DATA_CLASS', () => {
      expect(configErrorFor({ ...validEnv, DATA_CLASS: 'anonymised' }).message).toContain(
        'DATA_CLASS',
      );
    });

    it('requires ANTHROPIC_API_KEY when the switch is on', () => {
      const error = configErrorFor({ ...validEnv, ALLOW_EXTERNAL_MODEL: 'true' });

      expect(error.message).toContain('ANTHROPIC_API_KEY');
    });

    it('accepts a key in a deployed environment while the switch stays off', () => {
      const config = loadConfig({
        ...validEnv,
        PLATFORM_ENV: 'platform-dev',
        ANTHROPIC_API_KEY: FAKE_API_KEY,
      });

      expect(config.ai.allowExternalModel).toBe(false);
    });

    it('never echoes the API key in an error', () => {
      const error = configErrorFor({
        ...validEnv,
        PLATFORM_ENV: 'platform-prod',
        ALLOW_EXTERNAL_MODEL: 'true',
        ANTHROPIC_API_KEY: FAKE_API_KEY,
      });

      expect(error.message).not.toContain(FAKE_API_KEY);
    });

    it('reads model timeout, retries and file locations', () => {
      const config = loadConfig({
        ...validEnv,
        MODEL_TIMEOUT_MS: '5000',
        MODEL_MAX_RETRIES: '0',
        MODELS_FILE: 'x/models.yaml',
        ROUTING_FILE: 'x/routing.yaml',
        TEMPLATES_DIR: 'x/templates',
      });

      expect(config.ai).toMatchObject({
        timeoutMs: 5000,
        maxRetries: 0,
        modelsFile: 'x/models.yaml',
        routingFile: 'x/routing.yaml',
        templatesDir: 'x/templates',
      });
    });
  });

  it('reads worker settings', () => {
    const config = loadConfig({
      ...validEnv,
      WORKER_ENABLED: 'false',
      WORKER_POLL_INTERVAL_MS: '50',
      WORKER_BACKOFF_BASE_MS: '10',
      WORKER_MAX_ATTEMPTS: '3',
      WORKER_LEASE_MS: '1000',
    });

    expect(config.worker).toEqual({
      enabled: false,
      pollIntervalMs: 50,
      backoffBaseMs: 10,
      maxAttempts: 3,
      leaseMs: 1000,
    });
  });

  it('reads the process environment when no source is given', () => {
    for (const [key, value] of Object.entries(validEnv)) {
      vi.stubEnv(key, value);
    }
    try {
      expect(loadConfig().appVersion).toBe('abc123');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
