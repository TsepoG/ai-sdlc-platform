// @ts-check
// Build a platform stack the way the CDK app does: with the secrets stack it takes its key from.
import { App } from 'aws-cdk-lib';
import { PlatformStack, SecretsStack } from '../../infra/lib/index.js';

/**
 * Create a secrets stack and a platform stack in one app.
 * @param {'platform-dev' | 'platform-prod'} platformEnv Platform environment name.
 * @param {string} [imageTag] Image tag to deploy.
 * @param {import('../../infra/lib/domain.js').DomainSettings} [domain] Domain to serve HTTPS on.
 * @returns {{ platform: PlatformStack, secrets: SecretsStack }} The stacks.
 */
export function platformStacks(platformEnv, imageTag = 'abc1234', domain = undefined) {
  const app = new App();
  const secrets = new SecretsStack(app, 'Secrets', { platformEnv });
  const platform = new PlatformStack(app, 'Platform', {
    platformEnv,
    imageTag,
    anthropicApiKeySecret: secrets.anthropicApiKey,
    teamsWebhookUrlSecret: secrets.teamsWebhookUrl,
    domain,
  });
  return { platform, secrets };
}

/** Synthetic domain settings for tests. */
export const TEST_DOMAIN = Object.freeze({
  domainName: 'example.com',
  hostedZoneId: 'Z0123456789ABCDEFGHIJ',
  host: 'dev.example.com',
});
