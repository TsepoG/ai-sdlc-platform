// @ts-check
import * as oidc from 'openid-client';
import { UnauthenticatedError } from '../errors/index.js';

/** Scopes asked for: identity, email and name. Nothing else is needed. */
const SCOPES = 'openid email profile';
const PROVIDER_TIMEOUT_SECONDS = 10;

/**
 * @typedef {object} OidcSettings
 * @property {string} issuer Issuer URL; discovery reads `<issuer>/.well-known/openid-configuration`.
 * @property {string} clientId App client ID.
 * @property {string} clientSecret App client secret; never logged.
 * @property {string} redirectUri The callback URL registered with the provider.
 * @property {string} postLogoutRedirectUri Where the provider sends people after sign-out.
 * @property {string | undefined} logoutUrl A full provider sign-out URL, for providers (Cognito)
 *   without a standard `end_session_endpoint`.
 */

/**
 * @typedef {object} AuthorizationStart
 * @property {URL} url Where to send the browser.
 * @property {string} state Value the provider echoes back.
 * @property {string} nonce Value the ID token must carry.
 * @property {string} codeVerifier PKCE verifier.
 */

/**
 * @typedef {object} OidcClient
 * @property {() => Promise<AuthorizationStart>} startAuthorization Build the provider sign-in URL
 *   with fresh state, nonce and PKCE challenge.
 * @property {(callbackUrl: URL, checks: { state: string, nonce: string, codeVerifier: string }) => Promise<Record<string, unknown>>} finishAuthorization
 *   Exchange the code and return the validated ID token claims.
 * @property {() => Promise<string | undefined>} logoutUrl The provider sign-out URL, if any.
 */

/**
 * Create the OpenID Connect relying party. Uses `openid-client` (certified) for everything:
 * discovery, PKCE, state, nonce, and ID token validation (issuer, audience, expiry, nonce, and
 * the signature against the provider's JWKS). Nothing here is provider-specific (ADR 0007).
 * Discovery runs on first use and is retried after a failure, so a provider outage never stops
 * the service from starting.
 * @param {OidcSettings} settings Provider and client settings.
 * @param {{ fetch?: typeof fetch }} [deps] HTTP client (tests pass a fake provider).
 * @returns {OidcClient} The client.
 */
export function createOidcClient(settings, { fetch: fetchImpl } = {}) {
  /** @type {Promise<oidc.Configuration> | undefined} */
  let discovered;
  const configuration = () => {
    discovered ??= discover(settings, fetchImpl).catch((error) => {
      discovered = undefined;
      throw error;
    });
    return discovered;
  };
  return {
    startAuthorization: async () => {
      const config = await configuration();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: settings.redirectUri,
        scope: SCOPES,
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
      });
      return { url, state, nonce, codeVerifier };
    },
    finishAuthorization: async (callbackUrl, checks) => {
      const tokens = await oidc.authorizationCodeGrant(await configuration(), callbackUrl, {
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        pkceCodeVerifier: checks.codeVerifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (claims === undefined) {
        throw new UnauthenticatedError('The provider returned no ID token');
      }
      return claims;
    },
    logoutUrl: async () => {
      if (settings.logoutUrl !== undefined) {
        return settings.logoutUrl;
      }
      const config = await configuration();
      if (config.serverMetadata().end_session_endpoint === undefined) {
        return undefined;
      }
      return oidc
        .buildEndSessionUrl(config, { post_logout_redirect_uri: settings.postLogoutRedirectUri })
        .toString();
    },
  };
}

/**
 * Discover the provider and configure the client: client secret sent with HTTP Basic auth, and
 * ID token signatures checked against the provider's keys.
 * @param {OidcSettings} settings Provider and client settings.
 * @param {typeof fetch | undefined} fetchImpl HTTP client, or the global fetch.
 * @returns {Promise<oidc.Configuration>} The configuration.
 */
async function discover(settings, fetchImpl) {
  /** @type {oidc.DiscoveryRequestOptions} */
  const options = {
    timeout: PROVIDER_TIMEOUT_SECONDS,
    execute: [oidc.enableNonRepudiationChecks],
  };
  if (fetchImpl !== undefined) {
    options[oidc.customFetch] = fetchImpl;
  }
  const config = await oidc.discovery(
    new URL(settings.issuer),
    settings.clientId,
    undefined,
    oidc.ClientSecretBasic(settings.clientSecret),
    options,
  );
  if (fetchImpl !== undefined) {
    config[oidc.customFetch] = fetchImpl;
  }
  return config;
}
