// @ts-check
import { describe, expect, it } from 'vitest';
import { createOidcClient } from '../../src/auth/index.js';
import { createFakeProvider } from './fake-provider.js';

const ISSUER = 'https://idp.example/tenant';
const SETTINGS = {
  issuer: ISSUER,
  clientId: 'client',
  clientSecret: 'secret-placeholder',
  redirectUri: 'https://dev.example.com/auth/callback',
  postLogoutRedirectUri: 'https://dev.example.com/',
  logoutUrl: undefined,
};

describe('createOidcClient', () => {
  it('retries discovery after the provider was unreachable', async () => {
    const provider = await createFakeProvider({ ...SETTINGS, issuer: ISSUER });
    let down = true;
    /** @type {typeof fetch} */
    const flaky = async (input, init) => {
      if (down) {
        throw new TypeError('fetch failed');
      }
      return provider.fetch(input, init);
    };
    const client = createOidcClient(SETTINGS, { fetch: flaky });

    await expect(client.startAuthorization()).rejects.toThrow();
    down = false;

    expect((await client.startAuthorization()).url.origin).toBe('https://idp.example');
  });

  it('has no sign-out URL when the provider has none and none is configured', async () => {
    const provider = await createFakeProvider({ ...SETTINGS, endSession: false });
    const client = createOidcClient(SETTINGS, { fetch: provider.fetch });

    expect(await client.logoutUrl()).toBeUndefined();
  });

  it('uses the configured sign-out URL without asking the provider', async () => {
    const client = createOidcClient(
      { ...SETTINGS, logoutUrl: 'https://idp.example/logout?client_id=client' },
      {
        fetch: async () => {
          throw new Error('no network expected');
        },
      },
    );

    expect(await client.logoutUrl()).toBe('https://idp.example/logout?client_id=client');
  });

  it('refuses a token response without an ID token', async () => {
    const provider = await createFakeProvider(SETTINGS);
    /** @type {typeof fetch} */
    const noIdToken = async (input, init) => {
      const response = await provider.fetch(input, init);
      if (String(input).endsWith('/token') && response.ok) {
        const body = /** @type {Record<string, unknown>} */ (await response.json());
        delete body.id_token;
        return Response.json(body);
      }
      return response;
    };
    const client = createOidcClient(SETTINGS, { fetch: noIdToken });
    const start = await client.startAuthorization();
    const code = provider.authorize(start.url, { claims: { sub: 's', email: 'a@example.com' } });

    await expect(
      client.finishAuthorization(
        new URL(`${SETTINGS.redirectUri}?code=${code}&state=${start.state}`),
        start,
      ),
    ).rejects.toThrow();
  });
});
