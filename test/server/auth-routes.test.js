// @ts-check
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuthService } from '../../src/auth/index.js';
import { createTestDatabase } from '../db/test-database.js';
import { buildTestServer } from './helpers.js';

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const OWNER = {
  userId: 'owner',
  name: 'Synthetic Owner',
  email: 'owner@example.com',
  roles: ['product-owner'],
};
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** @type {import('../db/test-database.js').TestDatabase} */
let db;
/** @type {import('../../src/server/index.js').AppServer} */
let app;

/** Stand-in workflow: these tests only reach it once identity checks pass. */
const workflow = /** @type {import('../../src/initiatives/index.js').WorkflowService} */ (
  /** @type {unknown} */ ({
    getInitiative: async () => ({ id: UNKNOWN_ID }),
  })
);

beforeAll(async () => {
  db = await createTestDatabase();
  const auth = createAuthService({
    pool: db.pool,
    lifetimes: { idleMs: 7_200_000, maxMs: 43_200_000 },
  });
  ({ app } = buildTestServer({
    auth,
    workflow,
    config: { workflowApiEnabled: true, authMode: 'dev-headers' },
  }));
});

afterAll(async () => {
  await app.close();
  await db.close();
});

/**
 * Sign in through the dev sign-in route.
 * @param {Record<string, unknown>} [body] Who, with which roles.
 * @param {Record<string, string>} [headers] Extra headers (for example an old session cookie).
 * @returns {Promise<{ response: import('light-my-request').Response, cookie: string }>}
 *   The response and the `name=value` of its session cookie.
 */
async function devSignIn(body = OWNER, headers = {}) {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/dev-sign-in',
    headers: { ...SAME_ORIGIN, ...headers },
    payload: body,
  });
  const session = response.cookies.findLast(
    (cookie) => cookie.name === '__Host-session' && cookie.value !== '',
  );
  return { response, cookie: session === undefined ? '' : `__Host-session=${session.value}` };
}

describe('dev sign-in', () => {
  it('starts a session in a __Host- cookie that is HttpOnly, Secure and SameSite=Lax', async () => {
    const { response } = await devSignIn();

    expect(response.statusCode).toBe(200);
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toMatch(/^__Host-session=[\w-]{43};/);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Domain');
  });

  it('answers /me with the user and roles, never a token', async () => {
    const { cookie } = await devSignIn();

    const response = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });

    expect(response.json()).toEqual({
      id: expect.any(String),
      name: 'Synthetic Owner',
      email: 'owner@example.com',
      roles: ['product-owner'],
    });
    expect(response.body).not.toContain(cookie.split('=')[1]);
  });

  it('rotates the session: the old cookie stops working at the next sign-in', async () => {
    const first = await devSignIn();

    const second = await devSignIn(OWNER, { cookie: first.cookie });

    expect(second.cookie).not.toBe(first.cookie);
    const old = await app.inject({ method: 'GET', url: '/me', headers: { cookie: first.cookie } });
    expect(old.statusCode).toBe(401);
  });

  it('tells the web app to offer the dev sign-in form', async () => {
    const response = await app.inject({ method: 'GET', url: '/auth/methods' });

    expect(response.json()).toEqual({ provider: false, devSignIn: true });
  });

  it('refuses a malformed sign-in', async () => {
    const { response } = await devSignIn({ ...OWNER, roles: ['Not A Role'] });

    expect(response.statusCode).toBe(400);
  });
});

describe('identity on the API', () => {
  it('returns 401 from /me and the workflow routes without a session', async () => {
    const me = await app.inject({ method: 'GET', url: '/me' });
    const read = await app.inject({ method: 'GET', url: `/initiatives/${UNKNOWN_ID}` });

    expect([me.statusCode, read.statusCode]).toEqual([401, 401]);
  });

  it('serves the workflow routes to a signed-in member', async () => {
    const { cookie } = await devSignIn();

    const response = await app.inject({
      method: 'GET',
      url: `/initiatives/${UNKNOWN_ID}`,
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
  });

  it('shows a user with no role their profile, but refuses the workflow API (403)', async () => {
    const { cookie } = await devSignIn({ ...OWNER, userId: 'nobody', roles: [] });

    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });
    const read = await app.inject({
      method: 'GET',
      url: `/initiatives/${UNKNOWN_ID}`,
      headers: { cookie },
    });

    expect(me.json().roles).toEqual([]);
    expect(read.statusCode).toBe(403);
    expect(read.json().error.code).toBe('NO_ACCESS');
  });

  it('signs out: the session ends, its cookie is cleared, and the app is where to go', async () => {
    const { cookie } = await devSignIn();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...SAME_ORIGIN, cookie },
    });

    expect(response.json()).toEqual({ redirectTo: '/' });
    expect(String(response.headers['set-cookie'])).toMatch(
      /__Host-session=;.*Expires=Thu, 01 Jan 1970/,
    );
    const after = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });
});

describe('CSRF defence', () => {
  it('refuses a cross-site POST, even with a valid session', async () => {
    const { cookie } = await devSignIn();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'sec-fetch-site': 'cross-site', cookie },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('CROSS_SITE_REQUEST');
    const still = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });
    expect(still.statusCode).toBe(200);
  });

  it('refuses a POST from another origin', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/dev-sign-in',
      headers: { origin: 'https://evil.example' },
      payload: OWNER,
    });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a form-encoded POST from the same origin', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...SAME_ORIGIN, 'content-type': 'text/plain' },
      payload: 'x',
    });

    expect(response.statusCode).toBe(415);
  });
});

describe('security headers', () => {
  it('sends a strict CSP, HSTS, no framing, no sniffing and a same-origin referrer policy', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    const csp = String(response.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('same-origin');
  });

  it('sends them on errors too', async () => {
    const response = await app.inject({ method: 'GET', url: '/me' });

    expect(response.statusCode).toBe(401);
    expect(response.headers['content-security-policy']).toBeDefined();
  });
});

describe('without dev headers', () => {
  it('has no dev sign-in route and refuses requests that say nowhere they come from', async () => {
    const auth = createAuthService({
      pool: db.pool,
      lifetimes: { idleMs: 7_200_000, maxMs: 43_200_000 },
    });
    const { app: plain } = buildTestServer({ auth });

    const devRoute = await plain.inject({
      method: 'POST',
      url: '/auth/dev-sign-in',
      headers: SAME_ORIGIN,
      payload: OWNER,
    });
    const noOrigin = await plain.inject({ method: 'POST', url: '/auth/logout' });

    const methods = await plain.inject({ method: 'GET', url: '/auth/methods' });

    expect(devRoute.statusCode).toBe(404);
    expect(noOrigin.statusCode).toBe(403);
    expect(methods.json()).toEqual({ provider: false, devSignIn: false });
    await plain.close();
  });
});
