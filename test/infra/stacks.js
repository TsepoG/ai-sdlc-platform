// @ts-check
// Build a platform stack the way the CDK app does: with the secrets stack it takes its key from.
import { App } from 'aws-cdk-lib';
import { PlatformStack, SecretsStack } from '../../infra/lib/index.js';

/**
 * Create a secrets stack and a platform stack in one app.
 * @param {'platform-dev' | 'platform-prod'} platformEnv Platform environment name.
 * @param {string} [imageTag] Image tag to deploy.
 * @returns {{ platform: PlatformStack, secrets: SecretsStack }} The stacks.
 */
export function platformStacks(platformEnv, imageTag = 'abc1234') {
  const app = new App();
  const secrets = new SecretsStack(app, 'Secrets', { platformEnv });
  const platform = new PlatformStack(app, 'Platform', {
    platformEnv,
    imageTag,
    anthropicApiKeySecret: secrets.anthropicApiKey,
  });
  return { platform, secrets };
}
