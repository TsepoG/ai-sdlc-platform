// @ts-check
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestServer } from './helpers.js';

const INDEX_HTML = '<!doctype html><div id="root"></div>';

/** @type {string} */
let root;
/** @type {import('../../src/server/index.js').AppServer} */
let app;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'web-dist-'));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), INDEX_HTML);
  await writeFile(join(root, 'assets', 'index-abc123.js'), 'console.log(1);');
  await writeFile(join(root, '.secret'), 'hidden');
  ({ app } = buildTestServer({ webRoot: root }));
});

afterAll(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

/**
 * GET a path.
 * @param {string} url Path.
 * @returns {Promise<import('light-my-request').Response>} Response.
 */
function get(url) {
  return app.inject({ method: 'GET', url });
}

describe('the web app under /app/', () => {
  it('sends / to the app, keeping the query', async () => {
    const plain = await get('/');
    const failed = await get('/?signInError=failed');

    expect(plain.statusCode).toBe(302);
    expect(plain.headers.location).toBe('/app/');
    expect(failed.headers.location).toBe('/app/?signInError=failed');
  });

  it('serves index.html at /app/ with the security headers, revalidated on every load', async () => {
    const response = await get('/app/');

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(INDEX_HTML);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it.each(['/app/initiatives', '/app/initiatives/new', '/app/initiatives/123?tab=history'])(
    'serves index.html for the app route %s',
    async (url) => {
      const response = await get(url);

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe(INDEX_HTML);
      expect(response.headers['cache-control']).toBe('no-cache');
    },
  );

  it('serves hashed assets as immutable', async () => {
    const response = await get('/app/assets/index-abc123.js');

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it.each([
    ['a missing asset', 'GET', '/app/assets/missing.js'],
    ['a dot file', 'GET', '/app/.secret'],
    ['a path escaping the root', 'GET', '/app/../package.json'],
    ['a POST under /app/', 'POST', '/app/initiatives'],
  ])('answers %s with the JSON 404, never the app', async (_name, method, url) => {
    const response = await app.inject({
      method: /** @type {'GET' | 'POST'} */ (method),
      url,
      headers: { 'sec-fetch-site': 'same-origin' },
    });

    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('<div id="root">');
  });

  it.each(['/health', '/auth/nothing-here', '/initiatives', '/elsewhere'])(
    'never falls back to the app outside /app/: %s',
    async (url) => {
      const response = await get(url);

      expect(response.body).not.toContain('<div id="root">');
    },
  );
});

describe('without a built web app', () => {
  it('serves nothing under /app/ and does not redirect /', async () => {
    const { app: bare } = buildTestServer();

    expect((await bare.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
    expect((await bare.inject({ method: 'GET', url: '/app/' })).statusCode).toBe(404);
    await bare.close();
  });
});
