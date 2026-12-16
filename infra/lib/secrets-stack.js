// @ts-check
import { RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { APP_NAME } from './constants.js';

/**
 * Name of the Anthropic API key secret for a platform environment.
 * @param {string} platformEnv Platform environment name.
 * @returns {string} Secret name.
 */
export function anthropicApiKeySecretName(platformEnv) {
  return `${APP_NAME}/${platformEnv}/anthropic-api-key`;
}

/**
 * Name of the Teams incoming-webhook URL secret for a platform environment. The URL carries its
 * own signature, so it is a secret: whoever has it can post to the channel.
 * @param {string} platformEnv Platform environment name.
 * @returns {string} Secret name.
 */
export function teamsWebhookUrlSecretName(platformEnv) {
  return `${APP_NAME}/${platformEnv}/teams-webhook-url`;
}

/**
 * @typedef {object} SecretsStackProps
 * @property {string} platformEnv Platform environment the secrets belong to.
 */

/**
 * Long-lived secrets, kept apart from the platform stack so that destroying the platform stack
 * (pausing dev) never deletes them, and retained even if this stack is deleted. Values are put
 * in by hand (see README); CloudFormation only creates a random placeholder.
 */
export class SecretsStack extends Stack {
  /**
   * Create the secrets stack.
   * @param {import('constructs').Construct} scope Parent construct.
   * @param {string} id Stack ID.
   * @param {SecretsStackProps & import('aws-cdk-lib').StackProps} props Stack settings.
   */
  constructor(scope, id, { platformEnv, ...stackProps }) {
    super(scope, id, stackProps);
    this.anthropicApiKey = new Secret(this, 'AnthropicApiKey', {
      secretName: anthropicApiKeySecretName(platformEnv),
      description:
        'Anthropic API key for the stage agents. Set by hand. Used only where ' +
        'ALLOW_EXTERNAL_MODEL is true (dev, synthetic data only; ADR 0009).',
      removalPolicy: RemovalPolicy.RETAIN,
    });
    this.teamsWebhookUrl = new Secret(this, 'TeamsWebhookUrl', {
      secretName: teamsWebhookUrlSecretName(platformEnv),
      description:
        'URL of the Teams workflow that posts platform notifications. Set by hand; until then ' +
        'the generated placeholder is not an https URL, so notifications go to the log.',
      removalPolicy: RemovalPolicy.RETAIN,
    });
  }
}
