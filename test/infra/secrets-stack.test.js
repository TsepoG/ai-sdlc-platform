// @ts-check
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { anthropicApiKeySecretName } from '../../infra/lib/index.js';
import { platformStacks } from './stacks.js';

describe('SecretsStack', () => {
  it.each(/** @type {const} */ (['platform-dev', 'platform-prod']))(
    'keeps the Anthropic key secret for %s, retained when its stack is deleted',
    (platformEnv) => {
      const template = Template.fromStack(platformStacks(platformEnv).secrets);

      const secrets = Object.values(template.findResources('AWS::SecretsManager::Secret'));
      expect(secrets).toHaveLength(1);
      expect(secrets[0]).toMatchObject({
        DeletionPolicy: 'Retain',
        UpdateReplacePolicy: 'Retain',
        Properties: { Name: anthropicApiKeySecretName(platformEnv) },
      });
    },
  );

  it('holds no key in the template: the value is set by hand', () => {
    const template = Template.fromStack(platformStacks('platform-dev').secrets);

    const [secret] = Object.values(template.findResources('AWS::SecretsManager::Secret'));
    expect(secret.Properties.SecretString).toBeUndefined();
    expect(secret.Properties.GenerateSecretString).toEqual({});
  });

  it('is a stack of its own, so destroying the platform stack leaves the key', () => {
    const { platform, secrets } = platformStacks('platform-dev');

    expect(Template.fromStack(platform).findResources('AWS::SecretsManager::Secret')).not.toEqual(
      Template.fromStack(secrets).findResources('AWS::SecretsManager::Secret'),
    );
    expect(platform.dependencies).toContain(secrets);
    expect(secrets.dependencies).toEqual([]);
  });
});
