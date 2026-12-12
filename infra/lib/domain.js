// @ts-check
import { Annotations } from 'aws-cdk-lib';

/** Host label per platform environment: the service is served at `<label>.<domainName>`. */
export const HOST_LABELS = /** @type {const} */ ({
  'platform-dev': 'dev',
  'platform-prod': 'app',
});

/** Context flag the deploy workflow sets so a deploy without domain values fails at synth. */
export const REQUIRE_DOMAIN_CONTEXT = 'requireDomain';

const DOMAIN_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HOSTED_ZONE_ID = /^Z[A-Z0-9]{1,31}$/;

/**
 * @typedef {object} DomainSettings
 * @property {string} domainName Registered domain, for example `example.com`.
 * @property {string} hostedZoneId Route 53 hosted zone ID of that domain.
 * @property {string} host Host the service is served at, for example `dev.example.com`.
 */

/**
 * Read a context value as a non-empty string.
 * @param {import('constructs').Node} node Construct node to read context from.
 * @param {string} key Context key.
 * @returns {string | undefined} The value, or undefined when unset or empty.
 */
function contextValue(node, key) {
  const value = node.tryGetContext(key);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Read the domain settings from CDK context (`domainName`, `hostedZoneId`), never from a lookup,
 * so synth needs no AWS credentials. Without them, synth still works without HTTPS and warns;
 * with `requireDomain=true` (set by the deploy workflow) a missing value is an error.
 * @param {import('aws-cdk-lib').App} app CDK app.
 * @param {keyof typeof HOST_LABELS} platformEnv Platform environment name.
 * @returns {DomainSettings | undefined} The settings, or undefined when not configured.
 * @throws {Error} When a value is malformed, or missing while `requireDomain` is true.
 */
export function readDomain(app, platformEnv) {
  const domainName = contextValue(app.node, 'domainName');
  const hostedZoneId = contextValue(app.node, 'hostedZoneId');
  if (domainName === undefined || hostedZoneId === undefined) {
    if (contextValue(app.node, REQUIRE_DOMAIN_CONTEXT) === 'true') {
      throw new Error(
        'domainName and hostedZoneId must be set in infra/cdk.json to deploy; ' +
          'a deployed environment is served only over HTTPS',
      );
    }
    Annotations.of(app).addWarning(
      'domainName and hostedZoneId are not set: synthesising without HTTPS. ' +
        'Deploys refuse to run until infra/cdk.json has them.',
    );
    return undefined;
  }
  if (!DOMAIN_NAME.test(domainName)) {
    throw new Error(`domainName "${domainName}" is not a valid lower-case domain name`);
  }
  if (!HOSTED_ZONE_ID.test(hostedZoneId)) {
    throw new Error(`hostedZoneId "${hostedZoneId}" is not a Route 53 hosted zone ID`);
  }
  return { domainName, hostedZoneId, host: `${HOST_LABELS[platformEnv]}.${domainName}` };
}
