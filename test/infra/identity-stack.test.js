// @ts-check
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  allowedBaseUrls,
  IdentityStack,
  oidcClientSecretName,
  ROLE_GROUPS,
} from '../../infra/lib/index.js';
import { TEST_DOMAIN } from './stacks.js';

/**
 * Synthesize an identity stack.
 * @param {'platform-dev' | 'platform-prod'} [platformEnv] Platform environment.
 * @param {{ domain: import('../../infra/lib/domain.js').DomainSettings | undefined }} [options]
 *   Domain to serve on (none when undefined).
 * @returns {Template} Synthesized template.
 */
function synth(platformEnv = 'platform-dev', { domain } = { domain: TEST_DOMAIN }) {
  const stack = new IdentityStack(new App(), 'Identity', {
    platformEnv,
    domain,
    cognitoDomainPrefix: 'ai-sdlc-platform-dev',
  });
  return Template.fromStack(stack);
}

const dev = synth();

/**
 * The app client's properties.
 * @param {Template} template Synthesized template.
 * @returns {Record<string, unknown>} Client properties.
 */
function clientProps(template) {
  const [client] = Object.values(template.findResources('AWS::Cognito::UserPoolClient'));
  return client.Properties;
}

describe('IdentityStack user pool', () => {
  it('is retained and deletion-protected, so pausing dev never deletes users', () => {
    expect(() =>
      dev.hasResource('AWS::Cognito::UserPool', {
        DeletionPolicy: 'Retain',
        UpdateReplacePolicy: 'Retain',
        Properties: Match.objectLike({ DeletionProtection: 'ACTIVE' }),
      }),
    ).not.toThrow();
  });

  it('uses the Essentials feature plan', () => {
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::UserPool', { UserPoolTier: 'ESSENTIALS' }),
    ).not.toThrow();
  });

  it('lets only admins create users, who sign in by email', () => {
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::UserPool', {
        AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
        UsernameAttributes: ['email'],
      }),
    ).not.toThrow();
  });

  it('requires TOTP MFA and offers no SMS or email codes', () => {
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::UserPool', {
        MfaConfiguration: 'ON',
        EnabledMfas: ['SOFTWARE_TOKEN_MFA'],
      }),
    ).not.toThrow();
  });

  it('enforces a strong password policy with history', () => {
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::UserPool', {
        Policies: {
          PasswordPolicy: Match.objectLike({
            MinimumLength: 14,
            RequireLowercase: true,
            RequireUppercase: true,
            RequireNumbers: true,
            RequireSymbols: true,
            PasswordHistorySize: 5,
          }),
        },
      }),
    ).not.toThrow();
  });

  it('has one group per platform role', () => {
    const groups = Object.values(dev.findResources('AWS::Cognito::UserPoolGroup')).map(
      (group) => group.Properties.GroupName,
    );

    expect(groups).toEqual([...ROLE_GROUPS]);
  });

  it('serves managed login on a Cognito prefix domain with a branding style for the client', () => {
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::UserPoolDomain', {
        Domain: 'ai-sdlc-platform-dev',
        ManagedLoginVersion: 2,
      }),
    ).not.toThrow();
    expect(() =>
      dev.hasResourceProperties('AWS::Cognito::ManagedLoginBranding', {
        UseCognitoProvidedValues: true,
      }),
    ).not.toThrow();
  });
});

describe('IdentityStack app client', () => {
  it('is confidential and allows only the authorization code flow with openid, email, profile', () => {
    expect(clientProps(dev)).toMatchObject({
      GenerateSecret: true,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthScopes: ['openid', 'email', 'profile'],
      SupportedIdentityProviders: ['COGNITO'],
    });
  });

  it('allows no direct password sign-in', () => {
    expect(clientProps(dev).ExplicitAuthFlows).toEqual(['ALLOW_REFRESH_TOKEN_AUTH']);
  });

  it('sends dev users back to the dev host, or to a local run', () => {
    expect(clientProps(dev)).toMatchObject({
      CallbackURLs: [
        'https://dev.example.com/auth/callback',
        'http://localhost:8080/auth/callback',
      ],
      LogoutURLs: ['https://dev.example.com/', 'http://localhost:8080/'],
    });
  });

  it('never allows a local callback in prod', () => {
    const prod = synth('platform-prod', { domain: { ...TEST_DOMAIN, host: 'app.example.com' } });

    expect(clientProps(prod)).toMatchObject({
      CallbackURLs: ['https://app.example.com/auth/callback'],
      LogoutURLs: ['https://app.example.com/'],
    });
  });
});

describe('IdentityStack client secret', () => {
  it('keeps the client secret in Secrets Manager, read from the client at deploy time', () => {
    const [secret] = Object.values(dev.findResources('AWS::SecretsManager::Secret'));

    expect(secret.Properties.Name).toBe(oidcClientSecretName('platform-dev'));
    expect(JSON.stringify(secret.Properties.SecretString)).toContain('ClientSecret');
  });

  it('never outputs the client secret', () => {
    const outputs = dev.toJSON().Outputs;

    expect(Object.keys(outputs).sort()).toEqual([
      'ClientId',
      'IssuerUrl',
      'SignInUrl',
      'UserPoolId',
    ]);
    expect(JSON.stringify(outputs)).not.toContain('ClientSecret');
  });
});

describe('IdentityStack without a domain', () => {
  it('allows only a local run in dev', () => {
    expect(clientProps(synth('platform-dev', { domain: undefined })).CallbackURLs).toEqual([
      'http://localhost:8080/auth/callback',
    ]);
  });

  it('refuses prod, which would have no callback URL', () => {
    expect(() => synth('platform-prod', { domain: undefined })).toThrow(
      /platform-prod needs domainName/,
    );
  });
});

describe('allowedBaseUrls', () => {
  it('allows only a local run in dev when no domain is configured', () => {
    expect(allowedBaseUrls('platform-dev', undefined)).toEqual(['http://localhost:8080']);
  });

  it('allows nothing in prod without a domain', () => {
    expect(allowedBaseUrls('platform-prod', undefined)).toEqual([]);
  });
});
