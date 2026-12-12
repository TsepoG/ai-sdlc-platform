# 0007. Sign-in through standard OpenID Connect, with Amazon Cognito for now

**Status:** Accepted (2026-12-12), owner's decision of 11 Dec 2026. Revisit when the company
identity provider (Entra ID, Okta or Google) is chosen.

## Context

Phase 04 puts the workflow API and a web app on platform dev, which is reachable from the internet.
It needs sign-in with MFA, and roles that come from groups (core-design section 9). The company
identity provider (IdP) is still an open question, and the trial has a single user (the owner), so
waiting for company SSO would block the phase.

## Decision

1. **Amazon Cognito is the identity provider for now**, in `af-south-1`, in a long-lived
   `ai-sdlc-platform-identity-<env>` stack. Like the secrets stack, it is kept when dev is paused,
   and the user pool is retained with deletion protection on.
   - No self sign-up: an admin creates users and puts them in groups.
   - Sign-in by email, a strong password policy, and **TOTP MFA required**.
   - One group per role: `requester`, `contributor`, `product-owner`, `auditor`,
     `platform-admin`.
   - The **Essentials** feature plan. It is free up to 10,000 monthly active users, and supports
     managed login (the hosted sign-in page) and password history.
   - Hosted sign-in on a Cognito prefix domain. A custom sign-in domain would need a `us-east-1`
     certificate.
   - A **confidential** app client (with a secret) using only the authorization code flow. The
     secret is kept in Secrets Manager and injected into the task as `OIDC_CLIENT_SECRET`.
2. **The platform speaks only standard OpenID Connect.** The server is the relying party and uses
   a certified client library (`openid-client`). It never validates tokens itself.
   - It uses discovery, the authorization code flow with PKCE, `state` and `nonce`, and validates
     the ID token (issuer, audience, signature, expiry, nonce).
   - What is provider-specific is configuration: `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
     `OIDC_CLIENT_SECRET`, `OIDC_GROUPS_CLAIM` (default `cognito:groups`), `ROLE_GROUP_MAP` (group
     → role) and an optional `OIDC_LOGOUT_URL`.
   - Cognito's sign-out endpoint is not the standard one, so infra sets `OIDC_LOGOUT_URL` for it.
     A provider that advertises `end_session_endpoint` needs no such setting.
3. **The browser never holds tokens.** After the callback, the server keeps a session in
   PostgreSQL. The browser gets only a random session ID in an `HttpOnly`, `Secure`,
   `SameSite=Lax`, `__Host-` cookie, and the database stores only its hash. Roles are read from the
   ID token at sign-in, so a change of groups takes effect at the next sign-in.

## Consequences

- Swapping Cognito for the company IdP is a configuration and infrastructure change, not a code
  change. Tests show this by signing in through two fake providers with different issuers and group
  claims.
- MFA and password policy are Cognito's while it is the IdP; with company SSO they become the
  company's.
- Signing users out of Cognito when their platform session ends depends on `OIDC_LOGOUT_URL`. If it
  is missing for a provider without `end_session_endpoint`, only the platform session ends.
- Sessions are server-side, so revoking a session is a database delete. Every API request
  reads the session (one indexed lookup).
- `dev-headers` and the dev sign-in form stay available for local runs and tests only; config
  refuses them in any deployed environment.
