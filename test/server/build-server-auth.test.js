// @ts-check
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../../src/errors/index.js';
import { buildTestServer, testConfig } from './helpers.js';

const OIDC = {
  issuer: 'https://idp.example',
  clientId: 'client',
  clientSecret: 'secret-placeholder',
  groupsClaim: 'groups',
  roleGroupMap: {},
  logoutUrl: undefined,
};

describe('buildServer sign-in wiring', () => {
  it('refuses AUTH_MODE=oidc without a sign-in service and client', () => {
    expect(() =>
      buildTestServer({
        config: { authMode: 'oidc', auth: { ...testConfig.auth, oidc: OIDC } },
      }),
    ).toThrow(ConfigError);
  });

  it('trusts only as many proxies as configured for the client address', async () => {
    const { app } = buildTestServer({
      config: { auth: { ...testConfig.auth, trustProxyHops: 1 } },
    });
    app.get('/ip', async (request) => ({ ip: request.ip }));

    const response = await app.inject({
      method: 'GET',
      url: '/ip',
      headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.9' },
      remoteAddress: '192.0.2.10',
    });

    expect(response.json().ip).toBe('203.0.113.9');
    await app.close();
  });

  it('trusts no proxy by default', async () => {
    const { app } = buildTestServer();
    app.get('/ip', async (request) => ({ ip: request.ip }));

    const response = await app.inject({
      method: 'GET',
      url: '/ip',
      headers: { 'x-forwarded-for': '198.51.100.7' },
      remoteAddress: '192.0.2.10',
    });

    expect(response.json().ip).toBe('192.0.2.10');
    await app.close();
  });
});
