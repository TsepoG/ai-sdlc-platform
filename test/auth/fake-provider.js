// @ts-check
// An in-memory OpenID Connect provider for tests: discovery, JWKS and a token endpoint, reached
// through openid-client's customFetch hook, so no network is used. ID tokens are real RS256 JWTs,
// so the library validates signature, issuer, audience, expiry and nonce exactly as in AWS.
import { createHash, randomBytes } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const KEY_ID = 'test-key';
const TOKEN_SECONDS = 300;

/**
 * @typedef {object} FakeProviderOptions
 * @property {string} issuer Issuer URL (https).
 * @property {string} clientId Client ID.
 * @property {string} clientSecret Client secret.
 * @property {boolean} [endSession] Whether discovery advertises an end_session_endpoint.
 */

/**
 * @typedef {object} IssueOptions
 * @property {Record<string, unknown>} claims Identity claims (sub, email, name, groups, …).
 * @property {Record<string, unknown>} [override] Claims to force, e.g. a wrong nonce or audience.
 * @property {boolean} [wrongKey] Sign with a key the provider never published.
 */

/**
 * Create a fake provider.
 * @param {FakeProviderOptions} options Provider settings.
 * @returns {Promise<{ fetch: typeof fetch, authorize: (url: URL, options: IssueOptions) => string, tokenRequests: () => number }>}
 *   Its fetch, a function that "signs a person in" for an authorization URL and returns the code,
 *   and how many token requests it served.
 */
export async function createFakeProvider({ issuer, clientId, clientSecret, endSession = false }) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const stranger = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' };
  /** @type {Map<string, { params: URLSearchParams, issue: IssueOptions }>} */
  const codes = new Map();
  let tokenRequests = 0;
  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic'],
    ...(endSession ? { end_session_endpoint: `${issuer}/logout` } : {}),
  };

  /**
   * Answer the token request: check client, code, redirect URI and PKCE, then sign an ID token.
   * @param {Record<string, string>} headers Request headers.
   * @param {URLSearchParams} body Form body.
   * @returns {Promise<Response>} Token response.
   */
  async function token(headers, body) {
    tokenRequests += 1;
    // RFC 6749 §2.3.1: the client ID and secret are form-encoded before Base64.
    const [id, secret] = Buffer.from(String(headers.authorization).replace(/^Basic /, ''), 'base64')
      .toString()
      .split(':')
      .map((part) => decodeURIComponent(part.replaceAll('+', ' ')));
    const grant = codes.get(body.get('code') ?? '');
    codes.delete(body.get('code') ?? '');
    const challenge = createHash('sha256')
      .update(body.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      id !== clientId ||
      secret !== clientSecret ||
      grant === undefined ||
      body.get('redirect_uri') !== grant.params.get('redirect_uri') ||
      challenge !== grant.params.get('code_challenge')
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    const now = Math.floor(Date.now() / 1000);
    const idToken = await new SignJWT({
      nonce: grant.params.get('nonce'),
      ...grant.issue.claims,
      ...grant.issue.override,
    })
      .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
      .setIssuer(String(grant.issue.override?.iss ?? issuer))
      .setAudience(String(grant.issue.override?.aud ?? clientId))
      .setIssuedAt(now)
      .setExpirationTime(Number(grant.issue.override?.exp ?? now + TOKEN_SECONDS))
      .sign(grant.issue.wrongKey === true ? stranger.privateKey : privateKey);
    return Response.json({
      access_token: 'synthetic-access-token',
      token_type: 'Bearer',
      expires_in: TOKEN_SECONDS,
      id_token: idToken,
    });
  }

  /** @type {typeof fetch} */
  const fakeFetch = async (input, init) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json(metadata);
    }
    if (url === metadata.jwks_uri) {
      return Response.json({ keys: [jwk] });
    }
    if (url === metadata.token_endpoint) {
      return token(
        /** @type {Record<string, string>} */ (init?.headers),
        new URLSearchParams(String(init?.body)),
      );
    }
    return new Response('not found', { status: 404 });
  };

  return {
    fetch: fakeFetch,
    authorize: (url, issue) => {
      const code = randomBytes(16).toString('hex');
      codes.set(code, { params: url.searchParams, issue });
      return code;
    },
    tokenRequests: () => tokenRequests,
  };
}
