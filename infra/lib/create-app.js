// @ts-check
import { App } from 'aws-cdk-lib';
import {
  APP_NAME,
  DEFAULT_GITHUB_SUBJECT_PREFIX,
  ENV_SETTINGS,
  PLACEHOLDER_IMAGE_TAG,
  PLATFORM_ENVS,
} from './constants.js';
import { HOST_LABELS, readDomain } from './domain.js';
import { GithubOidcStack } from './github-oidc-stack.js';
import { IdentityStack } from './identity-stack.js';
import { PlatformStack } from './platform-stack.js';
import { RegistryStack } from './registry-stack.js';
import { SecretsStack } from './secrets-stack.js';

/**
 * Read a CDK context value as a string, falling back to a default.
 * @param {App} app CDK app.
 * @param {string} key Context key (`-c key=value`).
 * @param {string} fallback Value when the key is unset or empty.
 * @returns {string} Context value.
 */
function contextString(app, key, fallback) {
  const value = app.node.tryGetContext(key);
  return typeof value === 'string' && value !== '' ? value : fallback;
}

/**
 * Build the CDK app. Stacks set no `env`, so synth needs no AWS credentials and account and
 * region come from the deploying credentials.
 * @param {App} [app] CDK app to populate (defaults to a new one).
 * @returns {{ app: App, stacks: import('aws-cdk-lib').Stack[] }} The app and the stacks added to it.
 * @throws {Error} When `platformEnv` is not a known platform environment, or the domain settings
 *   are malformed or required but missing.
 */
export function createApp(app = new App()) {
  const platformEnv = contextString(app, 'platformEnv', 'platform-dev');
  if (!(platformEnv in ENV_SETTINGS)) {
    throw new Error(
      `Unknown platformEnv "${platformEnv}"; expected one of: ${PLATFORM_ENVS.join(', ')}`,
    );
  }
  const env = /** @type {keyof typeof ENV_SETTINGS} */ (platformEnv);

  const domain = readDomain(app, env);
  const secrets = new SecretsStack(app, `${APP_NAME}-secrets-${env}`, { platformEnv: env });
  const identity = new IdentityStack(app, `${APP_NAME}-identity-${env}`, {
    platformEnv: env,
    domain,
    cognitoDomainPrefix: contextString(
      app,
      'cognitoDomainPrefix',
      `${APP_NAME}-${HOST_LABELS[env]}`,
    ),
  });
  const stacks = [
    new RegistryStack(app, `${APP_NAME}-registry-${env}`, { platformEnv: env }),
    secrets,
    identity,
    new PlatformStack(app, `${APP_NAME}-${env}`, {
      platformEnv: env,
      imageTag: contextString(app, 'imageTag', PLACEHOLDER_IMAGE_TAG),
      anthropicApiKeySecret: secrets.anthropicApiKey,
      teamsWebhookUrlSecret: secrets.teamsWebhookUrl,
      domain,
      // Not in cdk.json: the deploy workflow passes the ALARM_EMAIL repository variable.
      alarmEmail: contextString(app, 'alarmEmail', '') || undefined,
      identity: {
        issuerUrl: identity.issuerUrl,
        clientId: identity.client.userPoolClientId,
        clientSecret: identity.clientSecret,
        signInBaseUrl: identity.signInBaseUrl,
      },
    }),
    new GithubOidcStack(app, `${APP_NAME}-github-oidc`, {
      githubSubjectPrefix: contextString(app, 'githubSubjectPrefix', DEFAULT_GITHUB_SUBJECT_PREFIX),
    }),
  ];
  return { app, stacks };
}
