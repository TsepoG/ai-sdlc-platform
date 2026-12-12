# Phase 04 — Sign-in and web app

**Goal:** a person signs in at `https://dev.<domain>` and runs the whole Brief
loop in the browser — create a request, read the agent's draft, edit it as a
new version, compare versions, answer questions, submit, and decide — with
roles that come from their sign-in groups. The workflow API leaves "local
only" and runs on platform dev, behind sign-in.

**Size:** about 1.5 weeks, delivered as a **series of small stacked PRs**
(see "How this phase is delivered").

**Read first:** `docs/design/core-design.md` §9 (roles), §10 (API) and §12
(MVP scope), `CODING_PRINCIPLES.md` §5, §8, §10 and §11, ADRs 0004–0006, and
the Phase 02–03 code in `src/server`, `src/initiatives`, `src/config` and
`infra/lib`.

## Decisions already made (owner, 11 Dec 2026)

- **Sign-in provider: Amazon Cognito for now**, in `af-south-1`. Company SSO
  (Entra ID, Okta or Google) comes later, so the platform talks **standard
  OpenID Connect** to whatever provider config names. Swapping to the company
  provider must be config and infra only, never a code change (the same idea
  as the vendor-neutral AI layer). Record as **ADR 0007**.
- **Domain:** a new domain the owner registers in Route 53. Dev is served at
  `dev.<domain>` over HTTPS with an ACM certificate. The sign-in page uses
  Cognito's own prefix domain (no custom sign-in domain, which would need a
  `us-east-1` certificate).
- **Trial users: the owner only, for now.** They hold every role. Others are
  added before the trial by putting them in groups; no code change.
- **Web app: a simple React app served by the same service** (same origin, one
  image, one deploy). Record as **ADR 0008**.
- **Separation of duties stays `off`** (ADR 0006). The role check always
  applies.
- **`ALLOW_EXTERNAL_MODEL` stays `false` on dev.** In the browser on dev, the
  Brief is drafted by the stub. The real model on dev is a Phase 05 decision
  that needs security sign-off. Synthetic data only, everywhere.

## How this phase is delivered

Same rules as Phase 03 (`CODING_PRINCIPLES.md` §8): **stacked PRs** of about
300–400 changed lines each, tests included, green CI on each; merged in order
with "Create a merge commit"; every description starts with **In plain
words**, using `.github/pull_request_template.md`.

| PR  | Branch                     | Contents                                                                                                                                                |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `docs/phase-04`            | This phase file (unchanged, then a Prettier-only commit if needed), ADR 0007, ADR 0008                                                                  |
| 2   | `feat/p04-identity-infra`  | Identity stack (Cognito); domain, certificate and HTTPS on the platform stack; HTTP → HTTPS redirect; smoke test over HTTPS. Workflow routes still off  |
| 3   | `feat/p04-auth`            | Config for `AUTH_MODE=oidc`; sign-in, callback and sign-out; sessions and users tables; group → role mapping; `GET /me`; security headers; CSRF defence |
| 4   | `feat/p04-permissions-api` | Permission matrix on every workflow route; new read routes (list, inbox, version history, diff, agent status)                                           |
| 5   | `feat/p04-web-shell`       | `web/` app: build, lint, tests, served by Fastify; sign-in/out, layout, initiative list, create form                                                    |
| 6   | `feat/p04-web-brief`       | Initiative page, version view, edit as new version, diff, questions, submit, decide, re-run agent                                                       |
| 7   | `feat/p04-enable-dev`      | Turn it on in platform dev (`AUTH_MODE=oidc`, workflow API on); smoke test expects 401 not 404; README owner steps; `CLAUDE.md`; roadmap                |

If a PR would go well over 400 lines (PR 6 might), split it further and say so
in the plan.

**Deploys:** the owner keeps `PLATFORM_DEPLOY_ENABLED=false` while merging
PRs 1–6, then turns it on and merges PR 7 (or runs the deploy workflow by
hand). Every PR must still be safe to deploy on its own.

## In scope

### A. Domain, certificate and HTTPS (infra, PR 2)

- Domain values come from **CDK context**, not lookups, so synth still needs
  no AWS credentials: `domainName` (for example `example.com`),
  `hostedZoneId`, and the dev host `dev.<domainName>`. Put the owner's values
  in `infra/cdk.json` (they are public in DNS anyway). Without them (for
  example in a fresh clone), synth must still work and simply skip HTTPS, with
  a clear warning; the deployed dev environment must refuse to deploy without
  them (tested).
- ACM certificate for the dev host, DNS-validated in the hosted zone.
- ALB: HTTPS listener on 443 with a modern TLS policy; port 80 only redirects
  to HTTPS. Route 53 alias record for the dev host → ALB.
- `ServiceUrl` output becomes `https://dev.<domainName>`.
- Smoke test (`deploy-platform.yml`) uses the HTTPS URL and also checks that
  plain HTTP redirects to HTTPS.
- CDK assertion tests for all of it.

### B. Identity stack (infra, PR 2)

- New long-lived stack `ai-sdlc-platform-identity-<env>`, like the secrets
  stack, so pausing dev doesn't delete users. User pool **retained**.
- User pool: no self sign-up (admins create users); sign-in by email; strong
  password policy; **TOTP MFA required**; deletion protection on.
- Pick the Cognito feature tier that stays inside the free tier while
  supporting TOTP and the hosted sign-in page; the PR says which and why.
- Groups, one per role: `requester`, `contributor`, `product-owner`,
  `auditor`, `platform-admin`.
- Hosted sign-in on a Cognito prefix domain (for example
  `ai-sdlc-platform-dev`).
- App client: **confidential** (with a secret), authorization code flow only,
  scopes `openid email profile`. Callback and sign-out URLs:
  `https://dev.<domainName>/auth/callback` and `/`; in platform dev only,
  also `http://localhost:8080/auth/callback` so the owner can sign in to a
  local run. Never in prod.
- The client secret goes into Secrets Manager (in this stack) and is
  injected into the task as `OIDC_CLIENT_SECRET`, like the Anthropic key.
  Never logged, never in outputs.
- Deploy workflow deploys the identity stack before the platform stack.

### C. Sign-in (server, PR 3)

- `AUTH_MODE` gains `oidc`. Config: `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET`, `PUBLIC_BASE_URL`, `OIDC_GROUPS_CLAIM` (default
  `cognito:groups`), `ROLE_GROUP_MAP` (group name → role; default identity
  mapping for the five groups), session lifetimes. All validated in
  `src/config`.
- **Rules:** `dev-headers` stays local/test only. In deployed environments,
  `WORKFLOW_API_ENABLED=true` is refused unless `AUTH_MODE=oidc` (tested).
- Flow, handled by the server (the browser never holds tokens):
  `GET /auth/login` → provider (authorization code + PKCE, `state`, `nonce`)
  → `GET /auth/callback` validates everything (issuer, audience, signature,
  expiry, nonce) → server-side session → redirect to the app.
  `POST /auth/logout` ends the session and redirects through the provider's
  sign-out.
- Use a maintained, certified OIDC client library (for example
  `openid-client`); read its types in `node_modules` before use. Don't hand-roll
  token validation.
- **Sessions** in PostgreSQL (new migration): random 256-bit session ID,
  stored only as a hash; user ID, roles, created, last seen, expires. Idle
  timeout 2 hours, absolute 12 hours. Roles are read from the ID token at
  sign-in; changing someone's groups takes effect at their next sign-in.
- **Users** table: provider subject (stable ID), email, display name, last
  sign-in. The actor ID in versions, decisions and audit events is the user's
  ID; the UI shows names.
- Cookie: `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
  Session ID rotated at sign-in.
- **CSRF:** every state-changing request must come from the same origin
  (check `Origin` / `Sec-Fetch-Site`) and send JSON; tested.
- Security headers on every response (`@fastify/helmet`): strict CSP (no
  inline script), HSTS, frame-ancestors none, no-sniff, referrer policy.
- Rate limit on `/auth/*`.
- `GET /me`: user ID, name, email, roles.
- A signed-in user with **no mapped role** gets a "no access" page and 403
  from the API.
- Audit events: `user.signed_in`, `user.signed_out` (no tokens, no
  claims dump).
- **Local and test:** `dev-headers` keeps working for tests and curl. Add a
  **dev sign-in form** (local/test only, refused elsewhere like
  `dev-headers`) that creates a normal session for a chosen user and roles,
  so the web app runs locally with no Cognito. With the dev values in `.env`,
  the owner can also sign in locally through real Cognito.

### D. Permissions and API (server, PR 4)

- One **permission matrix** in config (for example `config/permissions.yaml`,
  validated with Zod at startup): action → roles. Checked in the service
  layer for every workflow call, not only in routes. Defaults:

  | Action                        | Roles                                                                       |
  | ----------------------------- | --------------------------------------------------------------------------- |
  | Read anything                 | any mapped role                                                             |
  | Create an Initiative          | `requester`, `product-owner`                                                |
  | Save a version (edit a draft) | `contributor`, `product-owner`; `requester` on their own Initiatives' Brief |
  | Submit a package              | `contributor`, `product-owner`; `requester` on their own Initiatives' Brief |
  | Re-run the stage agent        | `contributor`, `product-owner`                                              |
  | Answer an open question       | `requester`, `contributor`, `product-owner`                                 |
  | Decide a gate                 | the gate's approver role (from the stage YAML), as today                    |

  The product owner can therefore create, edit, submit **and** approve
  (decided 10 Dec 2026). `auditor` reads only; `platform-admin` has no extra
  powers in the app yet. Agents never decide (unchanged).

- New routes (all behind sign-in):
  - `GET /initiatives` — list with status, current stage and step, updated
    at; simple paging.
  - `GET /me/inbox` — gates waiting for one of my roles, open blocking
    questions on Initiatives I created or edited, drafting steps paused
    after an agent failure.
  - `GET /artifacts/:id/versions` — version history (number, author, author
    type, created at, hash).
  - `GET /versions/:a/diff/:b` — line diff of two versions of the same
    artifact (refuse different artifacts); computed on the server.
  - Agent status on `GET /initiatives/:id`: queued, running, succeeded,
    failed or paused, with the latest run's model, tokens and cost.
- Every existing route keeps its behaviour and error codes (409 stale hash,
  403 missing role).

### E. Web app (`web/`, PRs 5 and 6)

- **Stack:** React with Vite, JavaScript (ESM) + JSDoc checked by `tsc`, like
  the rest of the repo (ADR 0001). Built into static files and served by
  Fastify from the same origin (`@fastify/static`), with the SPA fallback for
  app routes only (never for `/api`-style routes, `/auth/*` or `/health`). The
  Dockerfile builds it in the build stage.
- Same standards as the server: ESLint (add the React, hooks and
  accessibility plugins), Prettier, Vitest with Testing Library, ≥ 90%
  coverage, no new exclusions. Keep dependencies few and justify each one.
- Plain, accessible UI. No design system yet; simple CSS. Works on a laptop
  screen; readable on mobile.
- **Screens:**
  1. **Sign in / no access** — sign-in button; "no access" if no role.
  2. **Inbox** (home) — from `GET /me/inbox`.
  3. **Initiatives** — list; **New request** form (title, request, notes).
  4. **Initiative** — stage and step, agent status ("drafting…", "paused —
     re-run"), the four Brief outputs with their latest version, open
     questions, packages and gate status.
  5. **Version** — rendered Markdown (no raw HTML; sanitised), history,
     **compare** any two versions (diff view), **Edit** → Markdown text area
     with preview → **Save as new version**.
  6. **Submit for review** — picks the latest version of each output by
     default; shows the package hash once submitted.
  7. **Decide** — approve, request changes (feedback required) or reject;
     sends the package hash it showed. On 409, explain that the package
     changed and reload it.
  8. **Answer question** — inline on the Initiative page.
- Show who did what by name (agent versions marked as "drafted by agent").
- Every button the user's roles don't allow is hidden or disabled, but the
  server is the real check (tested both ways).

### F. Turn it on in dev (PR 7)

- Platform stack sets `AUTH_MODE=oidc`, `WORKFLOW_API_ENABLED=true`, the
  OIDC settings and secret; `ALLOW_EXTERNAL_MODEL` stays `false` (assertion
  tests).
- Smoke test: `/health`, `/ready`, `/stages` as today; `POST /initiatives`
  without a session → **401** (was 404); `GET /auth/login` → redirect to the
  Cognito domain; HTTP → HTTPS redirect.
- README: owner steps (register domain, fill `cdk.json`, create the user, add
  them to groups, set up MFA), local run with the dev sign-in form and with
  real Cognito, roles and the permission matrix, cost.
- `CLAUDE.md` current state; `docs/phases/ROADMAP.md` marks Phase 04 done when
  merged; `core-design.md` §13 records "SSO: Cognito for now (ADR 0007)".

## Dependencies

Expected: an OIDC client library (`openid-client`), `@fastify/cookie`,
`@fastify/static`, `@fastify/helmet`, `@fastify/rate-limit`, a diff library
(`diff`); for the web app `react`, `react-dom`, a router, a Markdown renderer
that doesn't render raw HTML, `vite` and its React plugin, Testing Library,
`jsdom`, and the ESLint React/hooks/accessibility plugins. Justify anything
else. No UI component framework.

## Out of scope

Company SSO (later, config only), the audit timeline UI and MS Teams
(Phase 05), comments on versions, real model on dev, platform prod, SLA
escalation, upstream-changed UI, real company data.

## Acceptance criteria

- [ ] The owner signs in at `https://dev.<domain>` with Cognito and TOTP, and
      signs out.
- [ ] HTTP redirects to HTTPS; the certificate is valid.
- [ ] In the browser on dev: create a request → stub draft appears → edit as a
      new version → compare versions → answer a question → submit → approve.
      "Request changes" restarts drafting with the feedback.
- [ ] A stale package hash is refused (409) and the UI explains it.
- [ ] Roles come from groups; a user with no mapped role gets no access; each
      action in the permission matrix is enforced on the server (tested per
      role).
- [ ] The product owner can create, edit, submit and approve.
- [ ] Without a session every workflow route returns 401; `dev-headers` and
      the dev sign-in form are refused outside local/test (tested).
- [ ] Tokens never reach the browser; session IDs are stored only as hashes;
      secrets never logged.
- [ ] Swapping Cognito for another OIDC provider needs config and infra only
      (shown by tests with a second fake provider config).
- [ ] Users survive pausing dev (identity stack retained).
- [ ] `npm run verify` and `npm run audit` pass; coverage ≥ 90% for server and
      web; SonarCloud green.
- [ ] Delivered as stacked PRs, each with "In plain words".

## Owner tasks

**Before the session starts**

1. Register a domain in Route 53 (console → Route 53 → Registered domains →
   Register). A `.com` is about $15 a year; cheaper endings exist. AWS
   creates the hosted zone ($0.50 a month).
2. Note the domain name and the hosted zone ID (Route 53 → Hosted zones);
   give both to the session in the kickoff prompt.
3. Upload this file to a new branch (see the kickoff prompt).

**After the PRs merge**

1. Turn deploys on, merge PR 7 (or run the deploy workflow).
2. Create your user and add it to all five groups (commands in the README),
   sign in, set up TOTP.
3. Walk the Brief loop in the browser; then pause dev as usual (identity and
   secrets stacks stay).
