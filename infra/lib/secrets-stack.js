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
        'Anthropic API key for the stage agents. Set by hand. Unused while ALLOW_EXTERNAL_MODEL ' +
        'is false, which it is in every deployed environment until security signs off (ADR 0005).',
      removalPolicy: RemovalPolicy.RETAIN,
    });
  }
}
