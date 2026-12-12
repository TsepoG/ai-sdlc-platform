// @ts-check
import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { readDomain } from '../../infra/lib/index.js';

/**
 * Read the domain settings from an app with the given context.
 * @param {Record<string, string>} context CDK context values.
 * @param {'platform-dev' | 'platform-prod'} [platformEnv] Platform environment.
 * @returns {ReturnType<typeof readDomain>} Domain settings.
 */
function read(context, platformEnv = 'platform-dev') {
  return readDomain(new App({ context }), platformEnv);
}

const VALID = { domainName: 'example.com', hostedZoneId: 'Z0123456789ABCDEFGHIJ' };

describe('readDomain', () => {
  it('serves platform dev at dev.<domainName>', () => {
    expect(read(VALID)).toEqual({ ...VALID, host: 'dev.example.com' });
  });

  it('serves platform prod at app.<domainName>', () => {
    expect(read(VALID, 'platform-prod')?.host).toBe('app.example.com');
  });

  it('returns undefined and warns when the domain is not configured', () => {
    const app = new App();

    expect(readDomain(app, 'platform-dev')).toBeUndefined();
    expect(JSON.stringify(app.node.metadata)).toContain('synthesising without HTTPS');
  });

  it('refuses to go on without a domain when the deploy requires one', () => {
    expect(() => read({ hostedZoneId: VALID.hostedZoneId, requireDomain: 'true' })).toThrow(
      /must be set in infra\/cdk.json to deploy/,
    );
  });

  it('accepts a configured domain when the deploy requires one', () => {
    expect(read({ ...VALID, requireDomain: 'true' })?.host).toBe('dev.example.com');
  });

  it('refuses a malformed domain name', () => {
    expect(() => read({ ...VALID, domainName: 'https://Example.com/' })).toThrow(
      /not a valid lower-case domain name/,
    );
  });

  it('refuses a malformed hosted zone ID', () => {
    expect(() => read({ ...VALID, hostedZoneId: 'zone-1' })).toThrow(/not a Route 53 hosted zone/);
  });
});
