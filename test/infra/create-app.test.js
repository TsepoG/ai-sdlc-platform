// @ts-check
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { createApp, signInSettings } from '../../infra/lib/index.js';

/**
 * Build the app with context and list the stack names it contains.
 * @param {Record<string, string>} context CDK context values.
 * @returns {string[]} Stack names.
 */
function stackNames(context) {
  return createApp(new App({ context })).stacks.map((stack) => stack.node.id);
}

describe('createApp', () => {
  it('defaults to platform-dev with registry, secrets, identity, platform and OIDC stacks', () => {
    expect(stackNames({})).toEqual([
      'ai-sdlc-platform-registry-platform-dev',
      'ai-sdlc-platform-secrets-platform-dev',
      'ai-sdlc-platform-identity-platform-dev',
      'ai-sdlc-platform-platform-dev',
      'ai-sdlc-platform-github-oidc',
    ]);
  });

  it('names stacks for the requested platform environment', () => {
    expect(
      stackNames({
        platformEnv: 'platform-prod',
        domainName: 'example.com',
        hostedZoneId: 'Z0123456789ABCDEFGHIJ',
      }),
    ).toContain('ai-sdlc-platform-platform-prod');
  });

  it('refuses an unknown platform environment', () => {
    expect(() => stackNames({ platformEnv: 'staging' })).toThrow(/Unknown platformEnv "staging"/);
  });

  it('does not pin an account or region, so synth needs no credentials', () => {
    const { stacks } = createApp(new App());

    for (const stack of stacks) {
      expect(stack.environment).toBe('aws://unknown-account/unknown-region');
    }
  });

  it('accepts githubSubjectPrefix and imageTag context overrides', () => {
    expect(() =>
      stackNames({ githubSubjectPrefix: 'repo:acme@1/other@2', imageTag: 'abc123' }),
    ).not.toThrow();
  });

  it('serves HTTPS on the configured domain', () => {
    const { stacks } = createApp(
      new App({ context: { domainName: 'example.com', hostedZoneId: 'Z0123456789ABCDEFGHIJ' } }),
    );
    const platform = /** @type {import('aws-cdk-lib').Stack} */ (
      stacks.find((stack) => stack.node.id === 'ai-sdlc-platform-platform-dev')
    );

    expect(() =>
      Template.fromStack(platform).hasOutput('ServiceUrl', { Value: 'https://dev.example.com' }),
    ).not.toThrow();
  });

  it('refuses to synthesise for a deploy without a domain', () => {
    expect(() => stackNames({ requireDomain: 'true' })).toThrow(/must be set in infra\/cdk.json/);
  });

  it('trusts the immutable subject prefix of this repo by default', () => {
    const { stacks } = createApp(new App());
    const oidcStack = stacks.find((stack) => stack.node.id === 'ai-sdlc-platform-github-oidc');

    const roles = Template.fromStack(
      /** @type {import('aws-cdk-lib').Stack} */ (oidcStack),
    ).findResources('AWS::IAM::Role');

    expect(JSON.stringify(roles)).toContain(
      'repo:TsepoG@66557542/ai-sdlc-platform@1423470779:environment:platform-dev',
    );
  });
});

/**
 * The platform stack's container environment and secret names, built by the CDK app.
 * @param {Record<string, string>} context CDK context values.
 * @returns {{ environment: Record<string, unknown>, secrets: Record<string, unknown> }} By name.
 */
function containerSettings(context) {
  const { stacks } = createApp(new App({ context }));
  const platform = /** @type {import('aws-cdk-lib').Stack} */ (
    stacks.find((stack) => stack.node.id === 'ai-sdlc-platform-platform-dev')
  );
  const [task] = Object.values(
    Template.fromStack(platform).findResources('AWS::ECS::TaskDefinition'),
  );
  const [container] = task.Properties.ContainerDefinitions;
  return {
    environment: Object.fromEntries(
      container.Environment.map((/** @type {{ Name: string, Value: unknown }} */ each) => [
        each.Name,
        each.Value,
      ]),
    ),
    secrets: Object.fromEntries(
      container.Secrets.map((/** @type {{ Name: string, ValueFrom: unknown }} */ each) => [
        each.Name,
        each.ValueFrom,
      ]),
    ),
  };
}

describe('sign-in on platform dev', () => {
  const DOMAIN_CONTEXT = { domainName: 'example.com', hostedZoneId: 'Z0123456789ABCDEFGHIJ' };

  it('turns on OIDC sign-in and the workflow API behind the HTTPS host', () => {
    const { environment } = containerSettings(DOMAIN_CONTEXT);

    expect(environment).toMatchObject({
      AUTH_MODE: 'oidc',
      WORKFLOW_API_ENABLED: 'true',
      PUBLIC_BASE_URL: 'https://dev.example.com',
      TRUST_PROXY_HOPS: '1',
      DATA_CLASS: 'synthetic',
      ALLOW_EXTERNAL_MODEL: 'true',
    });
    // Issuer, client ID and sign-out URL come from the identity stack.
    for (const name of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_LOGOUT_URL']) {
      expect(JSON.stringify(environment[name])).toContain('Fn::ImportValue');
    }
    expect(JSON.stringify(environment.OIDC_LOGOUT_URL)).toContain('/logout?client_id=');
  });

  it('injects the client secret from the identity stack, never as plain text', () => {
    const { environment, secrets } = containerSettings(DOMAIN_CONTEXT);

    expect(environment).not.toHaveProperty('OIDC_CLIENT_SECRET');
    expect(JSON.stringify(secrets.OIDC_CLIENT_SECRET)).toContain('Fn::ImportValue');
  });

  it('keeps sign-in and the workflow API off without a domain', () => {
    const { environment, secrets } = containerSettings({});

    expect(environment).not.toHaveProperty('AUTH_MODE');
    expect(environment).not.toHaveProperty('WORKFLOW_API_ENABLED');
    expect(secrets).not.toHaveProperty('OIDC_CLIENT_SECRET');
  });
});

describe('signInSettings', () => {
  it('sends people back to the platform’s home page after the provider signs them out', () => {
    const { environment } = signInSettings(
      { domainName: 'example.com', hostedZoneId: 'Z0123456789ABCDEFGHIJ', host: 'dev.example.com' },
      {
        issuerUrl: 'https://cognito-idp.af-south-1.amazonaws.com/pool',
        clientId: 'client123',
        clientSecret: /** @type {import('aws-cdk-lib/aws-secretsmanager').ISecret} */ (
          /** @type {unknown} */ ({})
        ),
        signInBaseUrl: 'https://login.example.auth.af-south-1.amazoncognito.com',
      },
    );

    expect(environment.OIDC_LOGOUT_URL).toBe(
      'https://login.example.auth.af-south-1.amazoncognito.com/logout?client_id=client123&logout_uri=https%3A%2F%2Fdev.example.com%2F',
    );
    expect(environment.OIDC_ISSUER).toBe('https://cognito-idp.af-south-1.amazonaws.com/pool');
  });
});

describe('platform prod, ready but off', () => {
  /** Prod as the deploy workflow would synthesise it, with synthetic domain and email. */
  const { stacks } = createApp(
    new App({
      context: {
        platformEnv: 'platform-prod',
        domainName: 'example.com',
        hostedZoneId: 'Z0123456789ABCDEFGHIJ',
        requireDomain: 'true',
        alarmEmail: 'owner@example.com',
      },
    }),
  );
  /**
   * The template of one of prod's stacks.
   * @param {string} name Stack name.
   * @returns {Template} Its template.
   */
  const template = (name) =>
    Template.fromStack(
      /** @type {import('aws-cdk-lib').Stack} */ (stacks.find((each) => each.node.id === name)),
    );
  const platform = template('ai-sdlc-platform-platform-prod');

  it('serves HTTPS on app.<domain>', () => {
    expect(() =>
      platform.hasResourceProperties('AWS::CertificateManager::Certificate', {
        DomainName: 'app.example.com',
      }),
    ).not.toThrow();
  });

  it('is for live data, with the external model off and sign-in on', () => {
    const environment = Object.values(platform.findResources('AWS::ECS::TaskDefinition'))[0]
      .Properties.ContainerDefinitions[0].Environment;

    expect(environment).toEqual(
      expect.arrayContaining([
        { Name: 'DATA_CLASS', Value: 'live' },
        { Name: 'ALLOW_EXTERNAL_MODEL', Value: 'false' },
        { Name: 'AUTH_MODE', Value: 'oidc' },
        { Name: 'PUBLIC_BASE_URL', Value: 'https://app.example.com' },
      ]),
    );
  });

  it('keeps the database: deletion-protected, and snapshotted if the stack goes', () => {
    const database = Object.values(platform.findResources('AWS::RDS::DBInstance'))[0];

    expect(database.Properties.DeletionProtection).toBe(true);
    expect(database.DeletionPolicy).toBe('Snapshot');
  });

  it('requires MFA in its own user pool', () => {
    expect(() =>
      template('ai-sdlc-platform-identity-platform-prod').hasResourceProperties(
        'AWS::Cognito::UserPool',
        { MfaConfiguration: 'ON' },
      ),
    ).not.toThrow();
  });

  it('has the same alarms as dev', () => {
    expect(() => platform.resourceCountIs('AWS::CloudWatch::Alarm', 4)).not.toThrow();
  });
});
