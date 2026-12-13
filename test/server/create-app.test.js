// @ts-check
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalContentStore } from '../../src/content/index.js';
import { ConfigError, RoutingError, StageConfigError } from '../../src/errors/index.js';
import { loadStages } from '../../src/stages/index.js';
import { createApp, dataPolicyOf } from '../../src/server/index.js';
import { createTestDatabase } from '../db/test-database.js';
import { captureLogger, REAL_STAGES_DIR, testConfig } from './helpers.js';

/** @type {import('../db/test-database.js').TestDatabase} */
let db;
/** @type {string} */
let dir;
/** @type {import('../../src/server/index.js').AppServer | undefined} */
let app;

beforeEach(async () => {
  db = await createTestDatabase({ migrated: false });
  dir = await mkdtemp(join(tmpdir(), 'app-content-'));
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/**
 * Create the app on the test database.
 * @param {Partial<import('../../src/server/create-app.js').AppDeps>} [overrides] Overrides.
 * @returns {Promise<import('../../src/server/index.js').AppServer>} The app.
 */
function create(overrides = {}) {
  return createApp({
    config: testConfig,
    logger: captureLogger().logger,
    pool: db.pool,
    contentStore: createLocalContentStore({ dir }),
    ...overrides,
  });
}

/** Shaped like an Anthropic key, but synthetic; no real key ever appears in tests. */
const FAKE_KEY = 'sk-ant-test-0000000000000000000000';

describe('createApp', () => {
  it('migrates the database before serving, and reports ready', async () => {
    app = await create();

    const ready = await app.inject({ method: 'GET', url: '/ready' });
    const { rows } = await db.pool.query('SELECT version FROM schema_migrations');

    expect(ready.statusCode).toBe(200);
    expect(rows.map((row) => row.version)).toContain('0001_initial_schema');
  });

  it('serves the built web app under /app/ when it is there, and warns when it is not', async () => {
    const webDistDir = await mkdtemp(join(tmpdir(), 'web-dist-'));
    await writeFile(join(webDistDir, 'index.html'), '<!doctype html><title>app</title>');
    const { logger, lines } = captureLogger();
    app = await create({ config: { ...testConfig, webDistDir } });
    const bare = await create({ logger });

    expect((await app.inject({ method: 'GET', url: '/app/' })).statusCode).toBe(200);
    expect((await bare.inject({ method: 'GET', url: '/app/' })).statusCode).toBe(404);
    expect(lines()).toContainEqual(
      expect.objectContaining({ msg: 'web app not built; /app/ is not served' }),
    );
    await bare.close();
    await rm(webDistDir, { recursive: true, force: true });
  });

  it('serves the stage configuration', async () => {
    app = await create();

    const response = await app.inject({ method: 'GET', url: '/stages' });

    expect(response.json().stages).toHaveLength(7);
  });

  it('refuses to start on an invalid stages directory', async () => {
    const stagesDir = join(REAL_STAGES_DIR, 'does-not-exist');

    await expect(create({ config: { ...testConfig, stagesDir } })).rejects.toThrow(
      StageConfigError,
    );
  });

  it('refuses to start when the permission matrix cannot be read', async () => {
    const permissionsFile = join(REAL_STAGES_DIR, 'no-permissions.yaml');

    await expect(create({ config: { ...testConfig, permissionsFile } })).rejects.toThrow(
      `Permission matrix ${permissionsFile} cannot be read`,
    );
  });

  it('refuses to start when the permission matrix names a stage that is not configured', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'permissions-'));
    const permissionsFile = join(dir, 'permissions.yaml');
    const text = await readFile(testConfig.permissionsFile, 'utf8');
    await writeFile(permissionsFile, text.replace('stages: [brief]', 'stages: [launch]'));

    await expect(create({ config: { ...testConfig, permissionsFile } })).rejects.toThrow(
      ConfigError,
    );
    await rm(dir, { recursive: true, force: true });
  });

  it('logs the StageConfigError details at fatal level', async () => {
    const { logger, lines } = captureLogger();
    const stagesDir = join(REAL_STAGES_DIR, 'does-not-exist');

    await create({ config: { ...testConfig, stagesDir }, logger }).catch(() => undefined);

    expect(lines()).toContainEqual(
      expect.objectContaining({
        level: 'fatal',
        msg: 'invalid stage configuration',
        issues: [expect.objectContaining({ source: stagesDir, path: '(root)' })],
      }),
    );
  });

  it('rethrows an unexpected loader error without logging it as a config problem', async () => {
    const { logger, lines } = captureLogger();
    const failure = new Error('disk on fire');

    await expect(create({ logger, loadStages: () => Promise.reject(failure) })).rejects.toBe(
      failure,
    );
    expect(lines().some((line) => line.msg === 'invalid stage configuration')).toBe(false);
  });

  it('refuses to start when migrations fail, closing the pool it opened', async () => {
    const config = {
      ...testConfig,
      database: { ...testConfig.database, host: '127.0.0.1', port: 1, name: 'none' },
    };

    await expect(create({ config, pool: undefined })).rejects.toThrow();
  });

  it('starts the job worker when enabled and stops it on close', async () => {
    app = await create({
      config: { ...testConfig, worker: { ...testConfig.worker, enabled: true, pollIntervalMs: 5 } },
    });
    await db.pool.query(
      `INSERT INTO jobs (type, payload, idempotency_key) VALUES ('log', '{}', 'startup-check')`,
    );

    let status = 'pending';
    for (let wait = 0; wait < 100 && status !== 'done'; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      ({ status } = (
        await db.pool.query(`SELECT status FROM jobs WHERE idempotency_key = 'startup-check'`)
      ).rows[0]);
    }

    expect(status).toBe('done');
  });

  it('starts with OIDC sign-in without contacting the provider until someone signs in', async () => {
    app = await create({
      config: {
        ...testConfig,
        authMode: 'oidc',
        auth: {
          ...testConfig.auth,
          publicBaseUrl: 'https://dev.example.com',
          oidc: {
            issuer: 'https://idp.invalid',
            clientId: 'client',
            clientSecret: 'secret-placeholder',
            groupsClaim: 'groups',
            roleGroupMap: {},
            logoutUrl: undefined,
          },
        },
      },
    });

    const me = await app.inject({ method: 'GET', url: '/me' });

    expect(me.statusCode).toBe(401);
  });

  it('registers the workflow routes only when enabled', async () => {
    app = await create({
      config: { ...testConfig, workflowApiEnabled: true, authMode: 'dev-headers' },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/initiatives/00000000-0000-4000-8000-000000000000',
      headers: { 'x-dev-user-id': 'u', 'x-dev-user-roles': 'auditor' },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.message).toBe('Initiative not found');
  });

  it('builds the agent runtime on the stub while external models are off', async () => {
    const { logger, lines } = captureLogger();

    app = await create({ logger });

    expect(lines()).toContainEqual(
      expect.objectContaining({
        msg: 'agent runtime ready',
        allowExternalModel: false,
        routes: { brief: 'stub/stub-model' },
      }),
    );
  });

  it('routes Brief to Anthropic when external models are allowed locally, without calling it', async () => {
    const { logger, lines } = captureLogger();
    const ai = {
      ...testConfig.ai,
      allowExternalModel: true,
      anthropicApiKey: FAKE_KEY,
      briefModel: 'claude-sonnet-5-5',
    };

    app = await create({ config: { ...testConfig, ai }, logger });

    const ready = lines().find((line) => line.msg === 'agent runtime ready');
    expect(ready).toMatchObject({ routes: { brief: 'anthropic/claude-sonnet-5-5' } });
    expect(JSON.stringify(lines())).not.toContain(FAKE_KEY);
  });

  it('falls back to the stub with one warning when the key is still the generated placeholder', async () => {
    const { logger, lines } = captureLogger();
    const placeholder = 'Zx8vQ2!generated-by-cloudformation';
    const ai = { ...testConfig.ai, allowExternalModel: true, anthropicApiKey: placeholder };

    app = await create({ config: { ...testConfig, ai }, logger });

    const warnings = lines().filter((line) => String(line.msg).includes('does not look like'));
    expect(warnings).toHaveLength(1);
    expect(lines()).toContainEqual(
      expect.objectContaining({ msg: 'agent runtime ready', routes: { brief: 'stub/stub-model' } }),
    );
    expect(JSON.stringify(lines())).not.toContain(placeholder);
  });

  it('refuses to start when the routed model has no prices in the catalogue', async () => {
    const ai = {
      ...testConfig.ai,
      allowExternalModel: true,
      anthropicApiKey: FAKE_KEY,
      briefModel: 'unpriced-model',
    };

    await expect(create({ config: { ...testConfig, ai } })).rejects.toThrow(
      /no prices in the model catalogue/,
    );
  });

  it.each([
    ['templates', { templatesDir: '/nowhere/templates' }, ConfigError],
    ['models', { modelsFile: '/nowhere/models.yaml' }, ConfigError],
    ['routing', { routingFile: '/nowhere/routing.yaml' }, ConfigError],
  ])('refuses to start without its %s file', async (_name, change, type) => {
    const config = { ...testConfig, ai: { ...testConfig.ai, ...change } };

    await expect(create({ config })).rejects.toBeInstanceOf(type);
  });

  it('refuses to start on a routing file it cannot parse', async () => {
    const routingFile = join(dir, 'routing.yaml');
    await writeFile(routingFile, 'stages: [');
    const config = { ...testConfig, ai: { ...testConfig.ai, routingFile } };

    await expect(create({ config })).rejects.toBeInstanceOf(RoutingError);
  });

  it('refuses to start when an enabled stage names an agent that is not registered', async () => {
    const stages = (await loadStages(REAL_STAGES_DIR)).map((stage) =>
      stage.key === 'brief' ? { ...stage, agent: 'missing-agent' } : stage,
    );

    await expect(create({ loadStages: async () => stages })).rejects.toThrow(
      /agent "missing-agent", which is not registered/,
    );
  });

  it('refuses to start when a stage allow-lists a tool the platform does not offer', async () => {
    const stages = (await loadStages(REAL_STAGES_DIR)).map((stage) =>
      stage.key === 'brief' ? { ...stage, agentTools: ['update_ticket'] } : stage,
    );

    await expect(create({ loadStages: async () => stages })).rejects.toBeInstanceOf(
      StageConfigError,
    );
  });
});

describe('dataPolicyOf', () => {
  it.each([
    ['synthetic', true, true],
    ['synthetic', false, false],
    ['live', false, false],
  ])(
    'with %s data and the external model %s, requires confirmation: %s',
    (dataClass, allowExternalModel, confirmationRequired) => {
      const config = {
        ...testConfig,
        dataClass: /** @type {'synthetic' | 'live'} */ (dataClass),
        ai: { ...testConfig.ai, allowExternalModel },
      };

      expect(dataPolicyOf(config)).toEqual({ dataClass, confirmationRequired });
    },
  );
});
