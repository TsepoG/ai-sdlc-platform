// @ts-check
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAuthService,
  createOidcClient,
  DEFAULT_ROLE_GROUP_MAP,
  hashToken,
} from '../../src/auth/index.js';
import { createFakeProvider } from '../auth/fake-provider.js';
import { createTestDatabase } from '../db/test-database.js';
import { buildTestServer, testConfig } from './helpers.js';

const BASE = 'https://dev.example.com';
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/**
 * Two providers that differ only in configuration: a Cognito-shaped one (groups in
 * `cognito:groups`, sign-out through a configured URL) and another (groups in `groups`, its own
 * group names, a standard end_session_endpoint). The same code serves both (ADR 0007).
 */
const PROVIDERS = /** @type {const} */ ({
  cognito: {
    issuer: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_SYNTHETIC',
    clientId: 'cognito-client',
    clientSecret: 'cognito-secret-placeholder',
    groupsClaim: 'cognito:groups',
    roleGroupMap: DEFAULT_ROLE_GROUP_MAP,
    logoutUrl:
      'https://synthetic.auth.af-south-1.amazoncognito.com/logout?client_id=cognito-client',
    endSession: false,
    groups: ['product-owner', 'auditor'],
  },
  other: {
    issuer: 'https://login.other-idp.example/oauth2/default',
    clientId: 'other-client',
    clientSecret: 'other-secret-placeholder',
    groupsClaim: 'groups',
    roleGroupMap: { 'Platform Product Owners': 'product-owner', Requesters: 'requester' },
    logoutUrl: undefined,
    endSession: true,
    groups: ['Platform Product Owners', 'Everyone'],
  },
});

/** @type {import('../db/test-database.js').TestDatabase} */
let db;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.close();
});

/** Stand-in workflow: these tests only reach it once identity checks pass. */
const workflow = /** @type {import('../../src/initiatives/index.js').WorkflowService} */ (
  /** @type {unknown} */ ({ getInitiative: async () => ({ id: UNKNOWN_ID }) })
);

/**
 * Build an app signing in through one fake provider.
 * @param {keyof typeof PROVIDERS} name Which provider.
 * @returns {Promise<{ app: import('../../src/server/index.js').AppServer, provider: Awaited<ReturnType<typeof createFakeProvider>> }>}
 *   The app and the provider.
 */
async function setUp(name) {
  const settings = PROVIDERS[name];
  const provider = await createFakeProvider({ ...settings, endSession: settings.endSession });
  const oidc = createOidcClient(
    {
      issuer: settings.issuer,
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
      redirectUri: `${BASE}/auth/callback`,
      postLogoutRedirectUri: `${BASE}/`,
      logoutUrl: settings.logoutUrl,
    },
    { fetch: provider.fetch },
  );
  const auth = createAuthService({
    pool: db.pool,
    lifetimes: { idleMs: 7_200_000, maxMs: 43_200_000 },
  });
  const { app } = buildTestServer({
    auth,
    oidc,
    workflow,
    config: {
      workflowApiEnabled: true,
      authMode: 'oidc',
      auth: {
        ...testConfig.auth,
        publicBaseUrl: BASE,
        oidc: {
          issuer: settings.issuer,
          clientId: settings.clientId,
          clientSecret: settings.clientSecret,
          groupsClaim: settings.groupsClaim,
          roleGroupMap: settings.roleGroupMap,
          logoutUrl: settings.logoutUrl,
        },
      },
    },
  });
  return { app, provider };
}

/**
 * Start a sign-in at /auth/login.
 * @param {import('../../src/server/index.js').AppServer} app App.
 * @param {string} [returnTo] Where to come back to.
 * @returns {Promise<{ location: URL, cookie: string, response: import('light-my-request').Response }>}
 *   The provider URL, the sign-in cookie and the response.
 */
async function login(app, returnTo) {
  const query = returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const response = await app.inject({ method: 'GET', url: `/auth/login${query}` });
  const signIn = response.cookies.find((cookie) => cookie.name === '__Host-signin');
  return {
    location: new URL(String(response.headers.location)),
    cookie: `__Host-signin=${signIn?.value}`,
    response,
  };
}

/**
 * Sign in end to end: login, the provider, then the callback.
 * @param {Awaited<ReturnType<typeof setUp>>} env App and provider.
 * @param {Partial<import('../auth/fake-provider.js').IssueOptions> & { groups?: unknown, returnTo?: string, state?: string }} [options]
 *   Who signs in, and anything to tamper with.
 * @returns {Promise<{ callback: import('light-my-request').Response, session: string }>}
 *   The callback response and the session cookie (empty when none was set).
 */
async function signIn({ app, provider }, options = {}) {
  const started = await login(app, options.returnTo);
  const name = /** @type {keyof typeof PROVIDERS} */ (
    started.location.origin === new URL(PROVIDERS.cognito.issuer).origin ? 'cognito' : 'other'
  );
  const code = provider.authorize(started.location, {
    claims: {
      sub: 'subject-1',
      email: 'owner@example.com',
      name: 'Synthetic Owner',
      [PROVIDERS[name].groupsClaim]: options.groups ?? PROVIDERS[name].groups,
      ...options.claims,
    },
    override: options.override,
    wrongKey: options.wrongKey,
  });
  const state = options.state ?? started.location.searchParams.get('state');
  const callback = await app.inject({
    method: 'GET',
    url: `/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: started.cookie },
  });
  const session = callback.cookies.find(
    (cookie) => cookie.name === '__Host-session' && cookie.value !== '',
  );
  return { callback, session: session === undefined ? '' : `__Host-session=${session.value}` };
}

describe.each(/** @type {const} */ (['cognito', 'other']))(
  'sign-in through the %s provider',
  (name) => {
    /** @type {Awaited<ReturnType<typeof setUp>>} */
    let env;

    beforeAll(async () => {
      env = await setUp(name);
    });

    afterAll(async () => {
      await env.app.close();
    });

    // What the deploy smoke test checks on dev: a browser's same-origin request with no session
    // is refused by sign-in (401); one that says nothing about its origin by the CSRF check (403).
    it.each([
      ['with its Origin, by sign-in', { origin: BASE }, 401],
      ['without Origin, by the CSRF check', {}, 403],
    ])('refuses a workflow call with no session %s', async (_, headers, status) => {
      const response = await env.app.inject({ method: 'POST', url: '/initiatives', headers });

      expect(response.statusCode).toBe(status);
    });

    it('tells the web app to sign in through the provider', async () => {
      const response = await env.app.inject({ method: 'GET', url: '/auth/methods' });

      expect(response.json()).toEqual({ provider: true, devSignIn: false });
    });

    it('sends the browser to the provider with PKCE (S256), state, nonce and the scopes', async () => {
      const { location, response } = await login(env.app);

      expect(response.statusCode).toBe(302);
      expect(location.href.startsWith(`${PROVIDERS[name].issuer}/authorize?`)).toBe(true);
      expect(Object.fromEntries(location.searchParams)).toMatchObject({
        client_id: PROVIDERS[name].clientId,
        response_type: 'code',
        scope: 'openid email profile',
        redirect_uri: `${BASE}/auth/callback`,
        code_challenge_method: 'S256',
        state: expect.any(String),
        nonce: expect.any(String),
        code_challenge: expect.any(String),
      });
    });

    it('keeps the pending sign-in server-side, stored by the hash of its cookie', async () => {
      const { cookie } = await login(env.app);

      const token = cookie.split('=')[1];
      const { rows } = await db.pool.query(
        'SELECT token_hash FROM auth_requests WHERE token_hash = $1',
        [hashToken(token)],
      );
      expect(rows).toHaveLength(1);
    });

    it('signs in: a session cookie, back to the page asked for, roles from the groups', async () => {
      const { callback, session } = await signIn(env, { returnTo: '/app/initiatives' });

      expect(callback.statusCode).toBe(302);
      expect(callback.headers.location).toBe('/app/initiatives');
      const me = await env.app.inject({ method: 'GET', url: '/me', headers: { cookie: session } });
      expect(me.json()).toMatchObject({ name: 'Synthetic Owner', email: 'owner@example.com' });
      expect(me.json().roles).toEqual(
        name === 'cognito' ? ['auditor', 'product-owner'] : ['product-owner'],
      );
    });

    it('never sends a token to the browser', async () => {
      const { callback } = await signIn(env);

      const everything = JSON.stringify({ headers: callback.headers, body: callback.body });
      expect(everything).not.toContain('synthetic-access-token');
      expect(everything).not.toMatch(/eyJ[\w-]+\.eyJ/);
    });

    it('gives a person whose groups map to no role a session but no access', async () => {
      const { session } = await signIn(env, { groups: ['Unrelated'] });

      const me = await env.app.inject({ method: 'GET', url: '/me', headers: { cookie: session } });
      const read = await env.app.inject({
        method: 'GET',
        url: `/initiatives/${UNKNOWN_ID}`,
        headers: { cookie: session },
      });
      expect(me.json().roles).toEqual([]);
      expect(read.statusCode).toBe(403);
    });

    it.each([
      ['a wrong nonce', { override: { nonce: 'not-the-nonce' } }],
      ['a wrong audience', { override: { aud: 'someone-else' } }],
      ['a wrong issuer', { override: { iss: 'https://attacker.example' } }],
      ['an expired token', { override: { exp: Math.floor(Date.now() / 1000) - 600 } }],
      ['a bad signature', { wrongKey: true }],
      ['no email', { claims: { email: undefined } }],
      ['a state that does not match', { state: 'tampered' }],
    ])('refuses an ID token with %s, and starts no session', async (_label, options) => {
      const { callback, session } = await signIn(env, options);

      expect(callback.statusCode).toBe(302);
      expect(callback.headers.location).toBe('/?signInError=failed');
      expect(session).toBe('');
    });

    it('refuses a callback without the sign-in cookie', async () => {
      const response = await env.app.inject({
        method: 'GET',
        url: '/auth/callback?code=x&state=y',
      });

      expect(response.headers.location).toBe('/?signInError=expired');
    });

    it('uses a pending sign-in only once', async () => {
      const started = await login(env.app);
      const code = env.provider.authorize(started.location, {
        claims: { sub: 's', email: 'owner@example.com' },
      });
      const url = `/auth/callback?code=${code}&state=${started.location.searchParams.get('state')}`;
      await env.app.inject({ method: 'GET', url, headers: { cookie: started.cookie } });

      const replay = await env.app.inject({
        method: 'GET',
        url,
        headers: { cookie: started.cookie },
      });

      expect(replay.headers.location).toBe('/?signInError=expired');
    });

    it.each(['//evil.example/', '/\\evil.example', 'https://evil.example/'])(
      'never returns to another host (%s)',
      async (returnTo) => {
        const { callback } = await signIn(env, { returnTo });

        expect(callback.headers.location).toBe('/');
      },
    );

    it('signs out through the provider', async () => {
      const { session } = await signIn(env);

      const response = await env.app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: { ...SAME_ORIGIN, cookie: session },
      });

      const target = new URL(response.json().redirectTo);
      const expected = {
        cognito: {
          url: 'https://synthetic.auth.af-south-1.amazoncognito.com/logout',
          params: { client_id: 'cognito-client' },
        },
        other: {
          url: `${PROVIDERS.other.issuer}/logout`,
          params: { client_id: 'other-client', post_logout_redirect_uri: `${BASE}/` },
        },
      }[name];
      expect({
        url: `${target.origin}${target.pathname}`,
        params: Object.fromEntries(target.searchParams),
      }).toEqual(expected);
    });
  },
);

describe('sign-in rate limit', () => {
  it('answers 429 after 30 requests a minute to /auth/*', async () => {
    const { app } = await setUp('cognito');

    const statuses = [];
    for (let request = 0; request < 31; request += 1) {
      statuses.push((await app.inject({ method: 'GET', url: '/auth/login' })).statusCode);
    }

    expect(statuses.slice(0, 30).every((status) => status === 302)).toBe(true);
    expect(statuses[30]).toBe(429);
    await app.close();
  });
});
