// @ts-check
import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  AccountRecovery,
  CfnManagedLoginBranding,
  FeaturePlan,
  ManagedLoginVersion,
  Mfa,
  OAuthScope,
  UserPool,
  UserPoolClientIdentityProvider,
  UserPoolGroup,
} from 'aws-cdk-lib/aws-cognito';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { APP_NAME } from './constants.js';

/** One Cognito group per platform role; ROLE_GROUP_MAP maps them to roles by name. */
export const ROLE_GROUPS = /** @type {const} */ ([
  'requester',
  'contributor',
  'product-owner',
  'auditor',
  'platform-admin',
]);

/** Where the provider sends the browser back after sign-in, relative to the base URL. */
export const CALLBACK_PATH = '/auth/callback';

/** Base URL of a local run (`npm start`), allowed as a callback in platform dev only. */
export const LOCAL_BASE_URL = 'http://localhost:8080';

const MIN_PASSWORD_LENGTH = 14;
const PASSWORD_HISTORY_SIZE = 5;
const TEMP_PASSWORD_DAYS = 3;
const TOKEN_VALIDITY_MINUTES = 60;
const AUTH_SESSION_MINUTES = 5;

/**
 * Name of the OIDC client secret for a platform environment.
 * @param {string} platformEnv Platform environment name.
 * @returns {string} Secret name.
 */
export function oidcClientSecretName(platformEnv) {
  return `${APP_NAME}/${platformEnv}/oidc-client-secret`;
}

/**
 * Base URLs the app client may send people back to: the environment's HTTPS host and, in
 * platform dev only, a local run, so the owner can sign in to `npm start` through real Cognito.
 * @param {string} platformEnv Platform environment name.
 * @param {import('./domain.js').DomainSettings | undefined} domain Domain settings.
 * @returns {string[]} Base URLs, without a trailing slash.
 */
export function allowedBaseUrls(platformEnv, domain) {
  return [
    ...(domain === undefined ? [] : [`https://${domain.host}`]),
    ...(platformEnv === 'platform-dev' ? [LOCAL_BASE_URL] : []),
  ];
}

/**
 * @typedef {object} IdentityStackProps
 * @property {string} platformEnv Platform environment the users belong to.
 * @property {import('./domain.js').DomainSettings | undefined} domain Domain the service is served
 *   on; its HTTPS URL is the callback and sign-out URL.
 * @property {string} cognitoDomainPrefix Prefix of the Cognito sign-in domain (unique per region).
 */

/**
 * Who may sign in, kept apart from the platform stack so that pausing dev never deletes users:
 * a Cognito user pool (retained, deletion-protected, TOTP MFA required, no self sign-up), one
 * group per role, managed login on a Cognito prefix domain, and a confidential app client for
 * the authorization code flow, whose secret is kept in Secrets Manager (ADR 0007).
 */
export class IdentityStack extends Stack {
  /**
   * Create the identity stack.
   * @param {import('constructs').Construct} scope Parent construct.
   * @param {string} id Stack ID.
   * @param {IdentityStackProps & import('aws-cdk-lib').StackProps} props Stack settings.
   * @throws {Error} When no callback URL is allowed (an environment other than dev has no domain).
   */
  constructor(scope, id, { platformEnv, domain, cognitoDomainPrefix, ...stackProps }) {
    super(scope, id, stackProps);
    const baseUrls = allowedBaseUrls(platformEnv, domain);
    if (baseUrls.length === 0) {
      throw new Error(
        `${platformEnv} needs domainName and hostedZoneId: sign-in has no callback URL`,
      );
    }
    this.userPool = createUserPool(this, platformEnv);
    for (const groupName of ROLE_GROUPS) {
      new UserPoolGroup(this, `Group-${groupName}`, {
        userPool: this.userPool,
        groupName,
        description: `Platform role ${groupName} (mapped by ROLE_GROUP_MAP).`,
      });
    }
    this.signInDomain = this.userPool.addDomain('SignInDomain', {
      cognitoDomain: { domainPrefix: cognitoDomainPrefix },
      managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    this.client = this.userPool.addClient('WebClient', {
      // Confidential: the server holds the secret and exchanges the code; the browser never
      // sees a token.
      generateSecret: true,
      // No direct password APIs: people sign in only through the hosted page.
      authFlows: { user: false, userSrp: false, userPassword: false, adminUserPassword: false },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls: baseUrls.map((url) => `${url}${CALLBACK_PATH}`),
        logoutUrls: baseUrls.map((url) => `${url}/`),
      },
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      // Tokens are read once at sign-in; the platform keeps its own server-side session.
      idTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
      accessTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
      refreshTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
      authSessionValidity: Duration.minutes(AUTH_SESSION_MINUTES),
    });
    // Managed login shows no page for a client until it has a branding style; use Cognito's.
    new CfnManagedLoginBranding(this, 'SignInBranding', {
      userPoolId: this.userPool.userPoolId,
      clientId: this.client.userPoolClientId,
      useCognitoProvidedValues: true,
    });
    this.clientSecret = new Secret(this, 'OidcClientSecret', {
      secretName: oidcClientSecretName(platformEnv),
      description: 'Client secret of the platform web client; injected as OIDC_CLIENT_SECRET.',
      secretStringValue: this.client.userPoolClientSecret,
    });
    this.issuerUrl = this.userPool.userPoolProviderUrl;
    this.signInBaseUrl = this.signInDomain.baseUrl();
    addOutputs(this);
  }
}

/**
 * The user pool: admins create users, who sign in by email with a strong password and TOTP.
 * @param {Stack} scope Stack to create it in.
 * @param {string} platformEnv Platform environment name.
 * @returns {UserPool} The user pool.
 */
function createUserPool(scope, platformEnv) {
  return new UserPool(scope, 'UserPool', {
    userPoolName: `${APP_NAME}-${platformEnv}`,
    // Essentials: free up to 10,000 monthly active users; adds managed login and password
    // history. TOTP MFA has no tier restriction (ADR 0007).
    featurePlan: FeaturePlan.ESSENTIALS,
    selfSignUpEnabled: false,
    signInAliases: { email: true },
    signInCaseSensitive: false,
    autoVerify: { email: true },
    standardAttributes: { email: { required: true, mutable: true } },
    mfa: Mfa.REQUIRED,
    // Authenticator apps only: no SMS (cost, SIM swap) and no email codes.
    mfaSecondFactor: { otp: true, sms: false, email: false },
    passwordPolicy: {
      minLength: MIN_PASSWORD_LENGTH,
      requireLowercase: true,
      requireUppercase: true,
      requireDigits: true,
      requireSymbols: true,
      tempPasswordValidity: Duration.days(TEMP_PASSWORD_DAYS),
      passwordHistorySize: PASSWORD_HISTORY_SIZE,
    },
    accountRecovery: AccountRecovery.EMAIL_ONLY,
    deletionProtection: true,
    // Users outlive the stack: deleting it (by mistake) must never delete who may sign in.
    removalPolicy: RemovalPolicy.RETAIN,
  });
}

/**
 * Outputs the owner needs to manage users; never the client secret.
 * @param {IdentityStack} stack The identity stack.
 * @returns {void}
 */
function addOutputs(stack) {
  new CfnOutput(stack, 'UserPoolId', { value: stack.userPool.userPoolId });
  new CfnOutput(stack, 'ClientId', { value: stack.client.userPoolClientId });
  new CfnOutput(stack, 'IssuerUrl', { value: stack.issuerUrl });
  new CfnOutput(stack, 'SignInUrl', { value: stack.signInBaseUrl });
}
