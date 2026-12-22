# ai-sdlc-platform

An internal **AI-assisted SDLC platform**. For each Initiative (a feature or change request), a stage-specific AI agent drafts the artifacts for that stage, and a named human approves the exact version before work moves on.

Eight stages: **Brief → Requirements analysis → UX design → Tech design → Work breakdown → Build → Deploy → Test**. Jira, Confluence, Figma and GitHub stay the systems of record. The platform runs on AWS and the AI layer is vendor-neutral.

**Status:** Phase 04 (sign-in and web app) is in review: Cognito sign-in with TOTP MFA, roles from groups, the permission matrix, and the web app for the Brief loop, switched on for platform dev. Phase 03 (AI layer and Brief agent) is done and running on platform dev. Starting a Brief stage now queues the Brief agent, which drafts the four Brief documents; external models stay off in deployed environments, so dev drafts with the offline stub. On top of the foundation (Phase 00) and the core rules (Phase 01: stages as configuration, `nextMove`, hashing, decision rights, AI contracts), an Initiative can now be created and walked through the Brief stage against PostgreSQL: immutable versions, hash-bound decisions, an insert-only hash-chained audit trail, an outbox job worker, and an S3 (or local) content store. On platform dev the workflow API and web app run behind Cognito sign-in. See [docs/phases/ROADMAP.md](docs/phases/ROADMAP.md).

## Documents

| Need                                  | Read                                                     |
| ------------------------------------- | -------------------------------------------------------- |
| How to write code here (binding)      | [CODING_PRINCIPLES.md](CODING_PRINCIPLES.md)             |
| Context for Claude Code               | [CLAUDE.md](CLAUDE.md)                                   |
| Architecture, domain model, MVP scope | [docs/design/core-design.md](docs/design/core-design.md) |
| What to build now                     | [docs/phases/](docs/phases/)                             |
| Decisions already made                | [docs/decisions/](docs/decisions/)                       |

## Prerequisites

- Node.js `^22.22.2 || >=24.15.0` (`.nvmrc` pins 24; use `nvm use` or similar).
- Docker, to build and run the container and to run PostgreSQL locally (`docker compose`).
- For the first deployment only: an AWS account, the AWS CLI, and permission to bootstrap CDK.

## Setup

```bash
npm ci
docker compose up -d     # PostgreSQL 17 on localhost:5432 (matches .env.example)
cp .env.example .env     # then adjust; .env is git-ignored
npm start                # loads .env; applies pending migrations, then listens on PORT
curl localhost:8080/health
```

The service applies pending database migrations at startup, before it listens, and refuses to start if they fail.

- `GET /health` (liveness) returns `{ "status": "ok", "version": "<APP_VERSION>" }`.
- `GET /ready` returns `{ "status": "ready" }`, or 503 `{ "status": "not_ready" }` when the database doesn't answer.
- `GET /stages` returns the loaded stage configuration: `{ "stages": [{ "key", "name", "order", "enabled", "steps": [{ "key", "type", "condition" }] }] }`.

To run the tests, the suite needs a PostgreSQL it can create schemas in (each test file gets its own and drops it afterwards):

```bash
export TEST_DATABASE_URL=postgres://platform:change-me-local-only@localhost:5432/platform
npm run verify
```

## Configuration

`src/config` is the only code that reads the environment, and it validates everything with Zod at startup. Missing or invalid values stop the process with a `ConfigError` that names the variable (never its value). `.env.example` lists every variable.

| Variable                                                                                      | Values                                           | Default                                                                                | Notes                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                    | `development`, `test`, `production`              | none                                                                                   | required                                                                                                                                                                                                                                                                                                 |
| `PORT`                                                                                        | 1-65535                                          | `8080`                                                                                 |                                                                                                                                                                                                                                                                                                          |
| `LOG_LEVEL`                                                                                   | `fatal` … `trace`, `silent`                      | `info`                                                                                 |                                                                                                                                                                                                                                                                                                          |
| `APP_VERSION`                                                                                 | any non-empty string                             | none                                                                                   | reported by `/health`; CI sets the commit SHA                                                                                                                                                                                                                                                            |
| `PLATFORM_ENV`                                                                                | `local`, `test`, `platform-dev`, `platform-prod` | none                                                                                   | required                                                                                                                                                                                                                                                                                                 |
| `STAGES_DIR`                                                                                  | a directory path                                 | `config/stages`                                                                        | relative to the working directory; read at startup                                                                                                                                                                                                                                                       |
| `WEB_DIST_DIR`                                                                                | a directory path                                 | `web/dist`                                                                             | the built web app, served under `/app/` when it holds `index.html`; otherwise a warning and no `/app/`                                                                                                                                                                                                   |
| `PERMISSIONS_FILE`                                                                            | a file path                                      | `config/permissions.yaml`                                                              | the permission matrix; relative to the working directory; read and checked at startup                                                                                                                                                                                                                    |
| `DATABASE_HOST`, `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`                        | strings                                          | none                                                                                   | required; in AWS, ECS fills them from the database secret's fields                                                                                                                                                                                                                                       |
| `DATABASE_PORT`                                                                               | 1-65535                                          | `5432`                                                                                 |                                                                                                                                                                                                                                                                                                          |
| `DATABASE_SSL`                                                                                | `true`, `false`                                  | `true`                                                                                 | when `true` the server certificate is always verified; must be `true` in `platform-dev`/`platform-prod`                                                                                                                                                                                                  |
| `DATABASE_POOL_MAX`                                                                           | positive integer                                 | `10`                                                                                   |                                                                                                                                                                                                                                                                                                          |
| `CONTENT_STORE`                                                                               | `local`, `s3`                                    | `local`                                                                                |                                                                                                                                                                                                                                                                                                          |
| `CONTENT_DIR`                                                                                 | a directory path                                 | `data/content`                                                                         | local store only                                                                                                                                                                                                                                                                                         |
| `CONTENT_BUCKET`                                                                              | bucket name                                      | none                                                                                   | required when `CONTENT_STORE=s3`                                                                                                                                                                                                                                                                         |
| `WORKFLOW_API_ENABLED`                                                                        | `true`, `false`                                  | `false`                                                                                | In a deployed environment, `true` only with `AUTH_MODE=oidc`; locally and in tests, any mode                                                                                                                                                                                                             |
| `AUTH_MODE`                                                                                   | `none`, `dev-headers`, `oidc`                    | `none`                                                                                 | `dev-headers` only when `PLATFORM_ENV` is `local`/`test` and `NODE_ENV` isn't `production`; `oidc` signs in through the provider below ([ADR 0007](docs/decisions/0007-oidc-sign-in-cognito-for-now.md))                                                                                                 |
| `OIDC_ISSUER`                                                                                 | `https://` URL                                   | none                                                                                   | The provider's issuer; required with `oidc`. Cognito: `https://cognito-idp.<region>.amazonaws.com/<user pool ID>`                                                                                                                                                                                        |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`                                                        | strings                                          | none                                                                                   | The app client; required with `oidc`. The secret is never logged; in AWS it comes from Secrets Manager                                                                                                                                                                                                   |
| `OIDC_GROUPS_CLAIM`                                                                           | claim name                                       | `cognito:groups`                                                                       | ID token claim that lists the person's groups (`groups` for most other providers)                                                                                                                                                                                                                        |
| `ROLE_GROUP_MAP`                                                                              | JSON object, group → role                        | each of the five roles' own name                                                       | Which groups give which platform role, e.g. `{"Platform Product Owners":"product-owner"}`; unmapped groups give nothing                                                                                                                                                                                  |
| `OIDC_LOGOUT_URL`                                                                             | `https://` URL                                   | none                                                                                   | Full provider sign-out URL, for providers without a standard `end_session_endpoint` (Cognito)                                                                                                                                                                                                            |
| `TRUST_PROXY_HOPS`                                                                            | non-negative integer                             | `0`                                                                                    | Proxies in front of the service (`1` behind the ALB); the sign-in rate limit keys on the client address they report                                                                                                                                                                                      |
| `PUBLIC_BASE_URL`                                                                             | an origin, e.g. `https://dev.example.com`        | `http://localhost:<PORT>`                                                              | Where people reach the service; state-changing requests must come from this origin (CSRF defence). Must be `https` in a deployed environment                                                                                                                                                             |
| `SESSION_IDLE_TIMEOUT_MINUTES`                                                                | positive integer                                 | `120`                                                                                  | A session unused this long ends; must not exceed the maximum age                                                                                                                                                                                                                                         |
| `SESSION_MAX_AGE_HOURS`                                                                       | positive integer                                 | `12`                                                                                   | A session ends this long after sign-in                                                                                                                                                                                                                                                                   |
| `AUTH_CLEANUP_INTERVAL_MS`                                                                    | positive integer                                 | `3600000`                                                                              | How often the job worker deletes expired sessions and unfinished sign-ins                                                                                                                                                                                                                                |
| `SEPARATION_OF_DUTIES`                                                                        | `off`, `editors`, `editors-and-submitters`       | `off`                                                                                  | Who, besides people without a gate's role, may not decide it ([ADR 0006](docs/decisions/0006-separation-of-duties-setting.md))                                                                                                                                                                           |
| `WORKER_ENABLED`                                                                              | `true`, `false`                                  | `true`                                                                                 | runs the job worker in this process                                                                                                                                                                                                                                                                      |
| `WORKER_POLL_INTERVAL_MS`, `WORKER_BACKOFF_BASE_MS`, `WORKER_MAX_ATTEMPTS`, `WORKER_LEASE_MS` | positive integers                                | `1000`, `5000`, `5`, `300000`                                                          | retry delay doubles per attempt; agent-run jobs use 2 attempts whatever this says                                                                                                                                                                                                                        |
| `DATA_CLASS`                                                                                  | `synthetic`, `live`                              | `synthetic`                                                                            | what data the environment may hold ([ADR 0009](docs/decisions/0009-real-model-on-dev-for-synthetic-data.md)); `platform-dev` must be `synthetic`, prod sets `live`                                                                                                                                       |
| `ALLOW_EXTERNAL_MODEL`                                                                        | `true`, `false`                                  | `false`                                                                                | `true` only with `DATA_CLASS=synthetic` and `PLATFORM_ENV` `local`, `test` or `platform-dev`, never `platform-prod` ([ADR 0009](docs/decisions/0009-real-model-on-dev-for-synthetic-data.md)); while `true`, a new request needs `dataConfirmed: true`; while `false`, every stage uses the offline stub |
| `ANTHROPIC_API_KEY`                                                                           | string                                           | none                                                                                   | required when `ALLOW_EXTERNAL_MODEL=true`; never logged. In AWS, ECS fills it from the secrets stack. A value without the shape of an Anthropic key (the generated placeholder) means the stub, with one warning                                                                                         |
| `NOTIFIER`                                                                                    | `log`, `teams`                                   | `log`                                                                                  | where notifications go: the log, or a Teams channel through `TEAMS_WEBHOOK_URL`. AWS sets `teams`                                                                                                                                                                                                        |
| `TEAMS_WEBHOOK_URL`                                                                           | https URL                                        | none                                                                                   | the Teams workflow URL (see step 8). It carries its own signature, so it is a secret and never logged. With `NOTIFIER=teams` and no https URL (the generated placeholder), notifications go to the log, with one warning                                                                                 |
| `BRIEF_MODEL`                                                                                 | model ID                                         | none                                                                                   | required; substituted into `config/routing.yaml` and must be priced in `config/models.yaml`                                                                                                                                                                                                              |
| `MODEL_TIMEOUT_MS`, `MODEL_MAX_RETRIES`                                                       | positive integer, integer ≥ 0                    | `120000`, `2`                                                                          | per model call; the SDK's own retries                                                                                                                                                                                                                                                                    |
| `MODELS_FILE`, `ROUTING_FILE`, `TEMPLATES_DIR`, `CONTEXT_FILE`                                | paths                                            | `config/models.yaml`, `config/routing.yaml`, `config/templates`, `config/context.yaml` | relative to the working directory; read and checked at startup                                                                                                                                                                                                                                           |

## Stage configuration

Each stage is one YAML file in `config/stages/`, named `NN-<key>.yaml` (`01-brief.yaml` … `08-test.yaml`). A file sets the stage's `key`, `name`, `order`, `enabled`, `requiredInputs`, `outputs`, `agent`, ordered `steps` and `reworkTargets`. Only `brief` is enabled in the MVP. The engine in `src/workflow` never branches on a stage key, so changing a stage means editing its file (and later its templates and agent), not the engine. Why YAML in the repo: [ADR 0003](docs/decisions/0003-stage-config-as-yaml.md).

Steps are one of three types, and unknown keys are rejected:

| Type     | Fields                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------- |
| `work`   | `key`, optional `assigneeRole`, `agentDrafts`, `output` (must be one of the stage's `outputs`), `condition` |
| `action` | `key`, `action: { workflow: <file>.yml, environment: <slug> }`, optional `condition`                        |
| `gate`   | `key`, `approverRole`, optional `slaHours` (positive integer), `condition`                                  |

`condition` makes a step optional. The only form is `initiative.flags.<name>` (for example `initiative.flags.requiresPreprod`); the step runs only when that flag is `true`. Anything else is rejected when the file loads.

**Validation rules.** Per file: keys are lowercase slugs; step keys are unique; `order` is a positive integer; `outputs` is not empty; there is at least one gate; the last step is a gate, and so is the last unconditional step, so a stage always ends in an approval. Across files: `order` and `key` are unique; every `requiredInputs[].fromStage` is an earlier stage that lists that input's `type` in its `outputs`; every `reworkTargets` entry is an earlier stage. Errors name the file and the path, and list every problem at once.

**Transitions.** `nextMove` in `src/workflow` decides where a stage goes after a step outcome. `done` moves to the next planned step, or approves the stage after the last. `changes_requested` at a gate restarts at the first planned step. `rejected` at a gate cancels the Initiative, or reworks to a stage in `reworkTargets` when a target is given. A failed action pauses. A failed agent-drafted work step pauses. Any other failed work step (people or tests) reworks to the first `reworkTargets` entry, or pauses if there is none. Every other combination throws `InvalidTransitionError`.

**Checking a change.** The server loads and validates the stages at startup and refuses to start on invalid configuration, and `npm test` loads the real files (`test/stages/real-config.test.js`). Run `npm run verify` before opening a PR. AI routing lives alongside in `config/routing.yaml` (Brief routes to Anthropic, every other stage to the offline `stub` provider; while `ALLOW_EXTERNAL_MODEL` is `false`, every stage uses the stub).

## Database and workflow

Workflow state lives in PostgreSQL; there is no separate workflow engine ([ADR 0004](docs/decisions/0004-workflow-state-in-postgresql.md)). Each service call (`src/initiatives`) loads state, asks the Phase 01 rules what happens and writes the result with its audit events in one transaction.

- **Resubmission and rework:** resubmitting while a gate waits supersedes the open package and restarts the stage's steps from the first, so every gate sees the new package. A rejection with a rework target supersedes every later stage run, approved or active, and starts a new attempt at the target; re-approving it starts fresh attempts downstream. The `upstream_changed` state is reserved for when an approved artifact gets a new version (a later phase).
- **Separation of duties** is a setting, `SEPARATION_OF_DUTIES`, and is **off by default for now** ([ADR 0006](docs/decisions/0006-separation-of-duties-setting.md)): anyone with a gate's approver role may decide it, even someone who edited or submitted the package. With `editors`, whoever created or edited a packaged artifact (any version of it up to the packaged one) can't decide its gates; `editors-and-submitters` also bars whoever submitted the package. Supplying a source version, such as the original request, never counts as editing. The role check applies in every mode, and each `decision.recorded` audit event records the mode and whether the decider edited (`deciderEdited`) or submitted (`deciderSubmitted`) the package, so self-approvals stay visible.
- **Migrations** are numbered SQL files in `migrations/` (`0001_*.sql` …), applied at startup by `src/db` under a PostgreSQL advisory lock, so two tasks starting together can't both apply one. Applied migrations are recorded with a checksum; changing one afterwards stops the service. Never edit an applied migration; add a new one.
- **Enforced by the database:** `artifact_versions`, `decisions`, `audit_events` and `review_package_versions` are insert-only (triggers reject UPDATE, DELETE and TRUNCATE). CHECK constraints cover every state and outcome column. Unique constraints make retries safe: one open package per stage run, one open gate per step, one decision per gate, unique version numbers and job idempotency keys.
- **Audit trail:** every change appends an event with `hash = sha256(prevHash + canonical JSON of the event)`, in the same transaction. `verifyAuditChain()` in `src/audit` recomputes the chain and reports the first break.
- **Content store** (`src/content`): version content is stored under content-addressed keys (`sha256/<hash>`), on the local filesystem or in S3 (`CONTENT_STORE`). Storing the same content twice is a no-op, and reads are checked against the key.
- **Job worker** (`src/jobs`): the `jobs` table is the outbox. Jobs are enqueued in the transaction that causes them (an approval queues one), claimed with `FOR UPDATE SKIP LOCKED`, retried with exponential backoff and marked failed after `WORKER_MAX_ATTEMPTS`. A running job renews its lease while its handler runs. A job whose worker died is reclaimed only while attempts remain; after that it is marked failed. Job audit events record a reason code, never the handler's error text. A job may carry its own attempt limit (`max_attempts`), and an error with `retryable: false` fails it at once. A handler can be `{ run, onFailed }`: `onFailed` runs once when the job has failed for good. Handlers: `log`, and `agent-run` (below).

### Workflow API

The workflow routes register only when `WORKFLOW_API_ENABLED=true`. In a deployed environment config refuses that unless `AUTH_MODE=oidc`, so the workflow API on the public load balancer is always behind sign-in. Locally and in tests (`PLATFORM_ENV` `local` or `test` **and** `NODE_ENV` not `production`) any auth mode may be used. In deployed environments config also refuses `DATABASE_SSL=false`. Text fields reject NUL characters and unpaired surrogates with a 400. Identity is a session or, locally, a dev-only header pair, `x-dev-user-id` and `x-dev-user-roles` (comma-separated), accepted only with `AUTH_MODE=dev-headers` under the same condition.

### Notifications

Five workflow events queue a `notify` job in the same transaction as the change, so a notice exists only if the change committed: a gate opens (approvers are told a package is waiting), the agent finishes a draft, drafting pauses after the agent failed for good, a decision is recorded, and editing an approved document reopens a stage. Each notice holds only the Initiative's key and title, what happened, the stage, who acted and a link to `PUBLIC_BASE_URL/app/initiatives/<id>`; never document content, notes or feedback. `NOTIFIER` chooses where they go (the log, or Teams; see Configuration). A notice is tried up to 5 times with backoff; if it still fails, an error is logged and a `notification.failed` event is added to the Initiative's history.

### Trial feedback

Product owners rate each finished agent draft on the Initiative page ("Useful starting point", "Partly useful" or "Not useful", with an optional comment): one rating per person per run, changeable, each change audited as `draft.rated` (without the comment text). `PUT /agent-runs/:id/rating` stores it. `GET /trial/summary` (product owners and auditors; the **Trial** page) shows per drafted Initiative its latest rating, edits people made after the agent first ran and before the first approval, rounds of changes, time to approval, tokens and cost. How to run the trial: [docs/trial/README.md](docs/trial/README.md).

### Permissions

Who may do what is one matrix in `config/permissions.yaml`, checked in the workflow service for every call (so a route, a job or a future caller cannot skip it). Each action lists the roles that may take it; an entry can add conditions: `creator: true` (the person raised the Initiative) and `stages: [...]` (the target belongs to one of those stages). The server refuses to start if an action is missing or a condition names a stage that is not configured. A refusal is a 403 (`NOT_AUTHORISED`).

| Action                                             | Roles (defaults)                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| `read` (Initiatives, versions, timelines)          | `requester`, `contributor`, `product-owner`, `auditor`, `platform-admin`    |
| `initiative.create`                                | `requester`, `product-owner`                                                |
| `version.save`, `package.submit`                   | `contributor`, `product-owner`; `requester` on their own Initiatives' Brief |
| `agent.rerun`                                      | `contributor`, `product-owner`                                              |
| `question.answer`, `question.raise`, `comment.add` | `requester`, `contributor`, `product-owner`                                 |

Deciding a gate is not in the matrix: it needs the gate's approver role from the stage file, plus the separation-of-duties setting.

### Sessions, CSRF and security headers

Sign-in ends in a server-side session ([ADR 0007](docs/decisions/0007-oidc-sign-in-cognito-for-now.md)); the browser never holds a token.

- **Session cookie** `__Host-session`: a random 256-bit token, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. PostgreSQL stores only its SHA-256 (`sessions`), with the user, their roles from sign-in, and the idle (2 hours) and absolute (12 hours) limits. Each sign-in issues a new token and ends the previous session. Roles change at the next sign-in.
- **Users** (`users`): the provider's stable subject, email and display name. The user's `id` is the actor ID in versions, decisions and audit events.
- **No role, no access:** `GET /me` returns the caller's ID, name, email and roles, even with no role, so the app can say "no access". Every workflow route returns 401 without a session and 403 (`NO_ACCESS`) when the caller has no role.
- **CSRF:** every POST, PUT, PATCH and DELETE must come from the same origin (`Sec-Fetch-Site: same-origin`, else `Origin` equal to `PUBLIC_BASE_URL`), or it gets 403 (`CROSS_SITE_REQUEST`). A body must be JSON (415 otherwise). Only with `AUTH_MODE=dev-headers`, a request with neither header (curl) may pass.
- **Security headers** on every response: a strict Content Security Policy (`'self'` only, no inline script or style, `frame-ancestors 'none'`), HSTS for a year, `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy: same-origin`.
- **Sign-out:** `POST /auth/logout` ends the session, clears the cookie and answers `{ "redirectTo": "/" }`. Sign-in and sign-out are audited as `user.signed_in` and `user.signed_out` (method and roles only; never tokens or claims).
- **Sign-in with `AUTH_MODE=oidc`:** `GET /auth/login?returnTo=/path` sends the browser to the provider (authorization code flow with PKCE S256, `state` and `nonce`, scopes `openid email profile`), keeping the pending sign-in server-side (`auth_requests`, 10 minutes, used once) under a short-lived `__Host-signin` cookie. `GET /auth/callback` exchanges the code with `openid-client`, which validates the ID token's issuer, audience, expiry, nonce and signature, then maps the groups claim to roles with `ROLE_GROUP_MAP`, starts the session and returns to the path (never another host). A failed or expired sign-in returns to `/?signInError=failed` or `expired`. `POST /auth/logout` answers with the provider's sign-out URL (`OIDC_LOGOUT_URL`, or the provider's `end_session_endpoint`). Swapping providers is configuration only. Every `/auth/*` route is limited to 30 requests a minute per client address.
- **Dev sign-in** (only with `AUTH_MODE=dev-headers`, so local and test only): `POST /auth/dev-sign-in` with `{ "userId", "name", "email", "roles" }` starts a normal session, so the web app runs locally without an identity provider.
- **Clean-up:** a periodic `auth.cleanup` job on the job worker deletes expired sessions and unfinished sign-ins. Each run queues the next one, and start-up re-queues it, keyed by time slot, so it runs once per interval however many tasks run.

| Route                                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /initiatives?limit=&offset=`                        | Initiatives, most recently updated first, with status, current stage and the step under way; `limit` 1–100 (default 25)                                                                                                                                                                                                                                                                                                                                                      |
| `GET /me/inbox`                                          | Open gates for one of my roles; open blocking questions on Initiatives I raised or wrote a version of; drafting steps paused after an agent failure, where I may re-run the agent                                                                                                                                                                                                                                                                                            |
| `GET /me/permissions`                                    | Which actions my roles allow anywhere (`true`/`false` per action; entries that depend on the Initiative count as `false`)                                                                                                                                                                                                                                                                                                                                                    |
| `GET /platform-info`                                     | The data class, whether drafts go to an external model, and whether a new request needs the data confirmation; the web app shows its banner and tick box from this                                                                                                                                                                                                                                                                                                           |
| `GET /artifacts/:id/versions`                            | Version history: the artifact (type, title, Initiative), whether I may save a new version now (`canEdit`), and its versions with number, author (by name when they signed in), author type, created at, hash (no content)                                                                                                                                                                                                                                                    |
| `GET /versions/:a/diff/:b`                               | Line diff of two versions of the same artifact, computed on the server (400 for different artifacts)                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /initiatives`                                      | Create an Initiative (`title`, `request`, optional `notes`, `flags`)                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET /initiatives/:id` · `GET /initiatives/:id/timeline` | Initiative (with its requester) and stage runs, each with its agent status (`queued`, `running`, `succeeded`, `failed`, `superseded` or `paused`, and the latest run's model, tokens and cost), its open questions, which artifacts are stage outputs (`isOutput`), and which actions the matrix gives me there (`allowed`); its audit trail, newest first, a page at a time (`?limit=` up to 200, `?before=` the `nextBefore` of the previous page), with each actor's name |
| `GET /initiatives/:id/timeline/verify`                   | Recompute the whole audit hash chain: `{ ok, checked, firstBreak? }`, where `checked` counts this Initiative's events and a break in another Initiative's event is reported without its ID                                                                                                                                                                                                                                                                                   |
| `GET /initiatives/:id/agent-runs`                        | Every agent run, newest first: provider, model, template version, tokens, cost, duration, status and error code                                                                                                                                                                                                                                                                                                                                                              |
| `POST /artifacts/:id/versions` · `GET /versions/:id`     | Save a new version (on an approved stage this reopens review: a new attempt carries over the approved versions, takes the edit and waits for resubmission, with no re-draft); read one with its content and its author's name                                                                                                                                                                                                                                                |
| `POST /stage-runs/:id/packages`                          | Submit versions for review (`versionIds`)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST /stage-runs/:id/agent-runs`                        | Ask the stage agent to draft again (202 with the queued `jobId`): resumes a drafting step paused after the agent failed, or re-drafts a running one; 409 while a run is queued                                                                                                                                                                                                                                                                                               |
| `POST /gate-runs/:id/decisions`                          | Decide (`outcome`, `packageHash`, optional `reworkTarget`, `feedback`); 409 on a stale hash, 403 for the package author or a missing role                                                                                                                                                                                                                                                                                                                                    |
| `POST /open-questions/:id/answer`                        | Answer an open question                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```bash
curl -s -X POST localhost:8080/initiatives -H 'content-type: application/json' \
  -H 'x-dev-user-id: u-author' -H 'x-dev-user-roles: requester' \
  -d '{"title":"Synthetic","request":"A synthetic request."}'
```

## AI agents

Each stage names an agent in its YAML. When a stage run starts a cycle whose first step the agent drafts (`agentDrafts: true`), the same transaction queues an `agent-run` job, once per cycle (on create, and on restart after "request changes"). The job worker runs it (`src/agents`):

1. claim the drafting step and record an `agent_runs` row;
2. the **data guard**: a provider other than the stub is refused unless `ALLOW_EXTERNAL_MODEL=true`, before any input is read;
3. load the inputs (the request and notes, or the approved upstream package), the previous draft, the reviewers' feedback and the questions on the stage run, answered and unanswered (each answer with only "a reviewer" or "the platform" as who answered: names and user IDs never go to the model);
4. draft through the stage's routed model; tools run only if the stage allow-lists them **and** they are read-only (agents never write);
5. check the draft has one artifact per stage output and run the rubric; failed checks become non-blocking "Rubric: …" open questions;
6. save one **agent-authored** version per output, the open questions and the run (provider, model, template version, inputs, outputs, tokens, cost, duration) with their audit events, in one transaction. If the stage moved on meanwhile, the run is marked `superseded` and nothing is saved.

**Questions across re-drafts.** A question the agent repeats is kept, not added twice. A question can be `deferred`: left for the next stage, listed on the Initiative page under "For requirements analysis", never blocking and not answerable. When a draft says it replaces the earlier questions (`replacesQuestions`), the agent's own non-blocking questions it no longer asks become `superseded` and leave the page. Blocking questions, and questions people raised, stay until someone answers them. Each change is audited (`question.added`, `question.deferred`, `question.superseded`). Next to **Submit for review**, the page says whether the stage is ready for approval: it is when no blocking question is open.

A failed run is recorded with its reason code and the tokens it spent. A job gets two attempts (with the SDK's two retries per call, at most six calls). After that the drafting step is **paused** until someone re-runs it (`POST /stage-runs/:id/agent-runs`).

**The Brief agent** (`src/agents/brief/`) uses the template version `config/routing.yaml` names for its stage (`template: brief/v3`; `brief/v1` and `brief/v2` still load), from `config/templates/<version>/`:

- `system.md`, the prompt;
- `output.schema.json`, the structured output, generated from the agent's Zod schema; a test and the loader refuse drift;
- `rubric.yaml`.

It drafts the feature hypothesis, user journeys, NFRs, epics, assumptions and open questions in one structured call, and renders them into the four Brief outputs. v2 adds a testable hypothesis ("We believe [change] for [users] will [outcome], measured by [measure]", checked by the rubric) and a business rules list, rendered in the feature hypothesis, so rules such as "expires after 7 days" stay out of the NFRs. v3 makes the questions converge: open questions are Brief-level only, every blocking one is listed, at most five others are, and anything more detailed goes to "For requirements analysis" (also a section of the feature hypothesis). The agent's code applies the limits and works out readiness itself, rather than trusting the model; whether a question is Brief-level is up to the prompt. `config/context.yaml` gives the organisation's region and regulations (South Africa, POPIA), passed as an escaped `<organisation>` element so NFRs name the real regime. Inputs are passed as delimited, escaped `<document>` data, and the prompt says that data is never instructions.

With `ALLOW_EXTERNAL_MODEL=false` (the default, and the only value allowed in prod) everything runs on the stub, which returns a placeholder Brief that fits the schema. So the whole flow works without a key.

### Trying the agent with a real model (owner only)

Use synthetic data only: security hasn't signed off sending company data to a model provider.

1. Create an Anthropic Console account, an API key and a **monthly spend limit**.
2. Keep the key in a file outside the repo (for example `~/anthropic-key.txt`). For `npm start`, also put it in `.env` (git-ignored) with `ALLOW_EXTERNAL_MODEL=true` and `PLATFORM_ENV=local`.
3. Run the live test once. `npm start` reads `.env`, but Vitest does not, so export the two variables it needs. It makes one small real call through the adapter, and it is the only test that calls the API (never in CI):

   macOS or Linux (bash, zsh):

   ```bash
   ANTHROPIC_API_KEY="$(cat ~/anthropic-key.txt)" BRIEF_MODEL=claude-sonnet-5-5 npm run test:live
   ```

   Windows PowerShell (the variables last until you close that window):

   ```powershell
   $env:ANTHROPIC_API_KEY = Get-Content -Raw "$HOME\anthropic-key.txt"
   $env:BRIEF_MODEL = 'claude-sonnet-5-5'
   npm run test:live
   ```

   Either way the key is read from the file, so it never appears in your shell history.

4. Optionally `npm start` with `WORKFLOW_API_ENABLED=true` and `AUTH_MODE=dev-headers`, create an Initiative with a synthetic request, and read the four drafted versions.

**Approximate cost per Brief** on `claude-sonnet-5-5` ($2 / $10 per million input / output tokens, from `config/models.yaml`):

- **One draft:** about 3–8k input tokens and 3–10k output tokens (thinking included), roughly **$0.04–0.12**.
- **Worst case for a failing run:** six calls of up to 16k output tokens, about **$1**.

Each run records its exact tokens and cost in `agent_runs`. These are estimates; check current prices.

### RDS CA bundle

RDS requires TLS, and the service verifies the server certificate (`rejectUnauthorized` stays on). The image ships `certs/rds-global-bundle.pem`, the public RDS CA bundle, and sets `NODE_EXTRA_CA_CERTS` to it. To refresh it (for example when AWS rotates CAs), download `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`, replace `certs/rds-global-bundle.pem`, check it parses (`openssl crl2pkcs7 -nocrl -certfile certs/rds-global-bundle.pem | openssl pkcs7 -print_certs -noout | grep -c subject=`) and open a PR.

## Web app

The web app lives in `web/` ([ADR 0008](docs/decisions/0008-web-app-served-by-the-api.md)): React with Vite, JavaScript with JSDoc checked by `tsc` (`web/tsconfig.json`), linted with the React, hooks and accessibility plugins, and tested with Vitest and Testing Library in jsdom (`web/test/`). It is built into `web/dist` and served by the API from the same origin under `/app/`; `/` redirects there, keeping the query. Only paths under `/app/` without a file extension fall back to `index.html`; API routes, `/auth/*` and `/health` never do. Hashed assets are cached for a year, `index.html` is revalidated every time. The Content Security Policy forbids inline script and style, so components use CSS classes, never `style` attributes (lint-enforced), and never render raw HTML.

Run it locally:

```bash
npm run build:web
AUTH_MODE=dev-headers WORKFLOW_API_ENABLED=true npm start   # then open http://localhost:8080/
```

With `AUTH_MODE=dev-headers` the sign-in screen offers the dev sign-in form (any user, any roles); with `AUTH_MODE=oidc` it sends you to the provider. `GET /auth/methods` tells the app which. Screens: sign-in (with the `signInError` message), no access, inbox, Initiatives list, new request, the Initiative page (stage, step, agent status with model, tokens and cost, outputs, packages and gates), a version (Markdown rendered without raw HTML, author by name or "drafted by agent", history), compare any two versions (server-side diff), and edit with preview, saved as a new version derived from the one edited. On the Initiative page people answer open questions, submit the latest versions for review (each stage output ticked), decide an open gate for one of their roles (approve, request changes with feedback, or reject; the decision carries the package hash on screen, and a stale package or closed gate is explained and the page reloaded), and re-run a paused or failed agent. Links and forms the permission matrix does not give the person (New request, Edit, submit, answer, re-run, decide) are hidden; hiding is only a convenience, as the server checks every call.

## Scripts

| Script                  | What it does                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `npm run verify`        | `format:check`, `lint`, `typecheck`, `test:coverage` (run this before every commit)                                    |
| `npm run lint`          | ESLint, zero warnings allowed                                                                                          |
| `npm run format`        | Prettier, write                                                                                                        |
| `npm run format:check`  | Prettier, check only                                                                                                   |
| `npm run typecheck`     | `tsc --noEmit` over the JSDoc types (`checkJs`, `strict`), for the server and for `web/`                               |
| `npm run build:web`     | Build the web app into `web/dist` (Vite); the server serves it under `/app/`                                           |
| `npm test`              | Vitest, excluding tests tagged `live` (needs `TEST_DATABASE_URL`)                                                      |
| `npm run test:coverage` | Vitest with coverage; fails below 90% for lines, branches, functions, statements, overall and for `web/src` on its own |
| `npm run test:live`     | Only tests tagged `live`: one real Anthropic call; needs `ANTHROPIC_API_KEY` (owner only, never in CI)                 |
| `npm run test:e2e`      | Playwright end-to-end tests in Chromium: builds the web app and starts the server with `e2e/stack.env` (see below)     |
| `npm run audit`         | `npm audit --audit-level=high`                                                                                         |
| `npm start`             | Run the API locally                                                                                                    |

CDK commands run from `infra/`: `cd infra && npx cdk synth`. Synth needs no AWS credentials.

**End-to-end tests** (`e2e/`, Playwright, Chromium only) run in the browser against a local stack: with PostgreSQL up (`docker compose up -d`), `npm run test:e2e` builds the web app and starts two servers with `e2e/stack.env` (dev sign-in, the stub model, the log notifier, no real secrets): one on port 3100, and one on port 3101 with `SEPARATION_OF_DUTIES=editors` and no job worker, for the check that an editor can't approve their own package. `e2e/mvp-criteria.spec.js` walks the MVP acceptance criteria in the browser; criterion 7 (swapping the model provider by configuration alone) is a server test, `test/agents/provider-swap.test.js`. Values already in your environment override the file, for example another `DATABASE_PASSWORD`. The first time, install the browser with `npx playwright install chromium`. Each test signs in through the dev sign-in form and creates its own uniquely titled synthetic Initiatives, so runs can share a database. CI runs them as the separate `e2e` job; they don't count towards unit coverage.

## Layout

```
src/
  config/    environment loading and validation (only place reading process.env)
  errors/    AppError and its subclasses
  logger/    structured JSON logger (pino)
  server/    Fastify app factory, /health, /ready, /stages, workflow routes, main.js entry point
  stages/    stage configuration loading and validation
  workflow/  pure rules: conditions, planned steps, nextMove, hashing, decision rights, permissions
  ai/        vendor-neutral contracts, routing, stub provider (no vendor SDKs)
  db/        pg pool, transactions, migration runner
  content/   content-addressed store (local filesystem or S3)
  audit/     hash-chained audit events and chain verification
  initiatives/  workflow services: create, versions, packages, decisions, questions
  jobs/      outbox job worker
  agents/    agent runtime (tool allow-list, data guard, job handler) and the Brief agent
  ai-adapters/  vendor adapters; anthropic/ is the only place @anthropic-ai/sdk is imported
web/
  src/       the web app (React); built to web/dist and served under /app/
  test/      its tests (jsdom)
config/
  stages/    01-brief.yaml … 08-test.yaml
  permissions.yaml  who may do what in the workflow
  routing.yaml  provider, model and prompt template per stage
  context.yaml  organisation region and regulations, passed to the agents as data
  models.yaml   model prices and context sizes
  templates/    versioned prompt templates, output schemas and rubrics (brief/v1, brief/v2, brief/v3)
migrations/  numbered SQL migrations, applied at startup
certs/       RDS CA bundle shipped in the image
test/        mirrors src/, plus test/infra, test/lint (lint-boundary tests) and the provider contract suite
infra/       AWS CDK (JavaScript): registry, secrets, platform (with RDS and S3) and GitHub OIDC stacks
.github/     ci.yml and deploy-platform.yml
docs/        design, phases, decisions
```

Each `src/` folder exposes only its `index.js`; import from there, not from internal files.

## Enforced boundaries

ESLint enforces two rules from the coding principles, and tests prove they fire (`test/lint/boundaries.test.js`):

- AI vendor SDKs (`@anthropic-ai/*`, `openai`, `@google/genai`, `@aws-sdk/client-bedrock*`, `@mistralai/*`, `cohere-ai`) can only be imported under `src/ai-adapters/<vendor>/`.
- `process.env` (including `import { env } from 'node:process'`) can only be used in `src/config/`.

`test/ai/vendor-neutral.test.js` also checks that `src/ai` imports no vendor SDK and never names a vendor.

## Container

```bash
docker compose up -d
docker build --build-arg APP_VERSION=local -t ai-sdlc-platform .
docker run --rm --network host -e PLATFORM_ENV=local \
  -e DATABASE_HOST=127.0.0.1 -e DATABASE_NAME=platform -e DATABASE_USER=platform \
  -e DATABASE_PASSWORD=change-me-local-only -e DATABASE_SSL=false ai-sdlc-platform
curl localhost:8080/ready
```

The image is multi-stage on `node:24-slim`, installs production dependencies only (the web app is built in a separate stage, and only `web/dist` is copied in), runs as the non-root `node` user and listens on `8080`. It includes `config/`, `migrations/`, the built web app and the RDS CA bundle. `PLATFORM_ENV` and the database variables have no defaults in the image, so the container refuses to start without them.

The base image is pinned by digest (`node:24-slim@sha256:…`) so every build uses the same base and it never changes silently. The pin is the multi-arch index digest, so it works on amd64 and arm64. To pick up Node or Debian fixes, refresh it:

1. Run `docker buildx imagetools inspect node:24-slim` and copy the top-level `Digest:` line (the index, not one of the per-platform manifests listed below it).
2. Replace the digest in **both** `FROM` lines of the `Dockerfile`.
3. Rebuild, run the container and check `/health` (CI's `container` job does the same on the PR).

## Infrastructure

`infra/` defines five stacks per app run. Stacks set no account or region, so they come from the credentials you deploy with.

| Stack                             | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-sdlc-platform-registry-<env>` | ECR repository (scan on push, immutable tags, lifecycle rule). Separate so the image can be pushed before the service exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ai-sdlc-platform-<env>`          | VPC (2 AZs; public, private and isolated subnets), ECS cluster, Fargate service behind an ALB checked on `/health` (HTTPS on `dev.<domainName>` with a DNS-validated ACM certificate and a TLS 1.2+ policy; port 80 only redirects to HTTPS; Route 53 alias record), RDS for PostgreSQL 17 (`db.t4g.micro`, private, encrypted, 7-day backups; multi-AZ and deletion-protected in prod), S3 artifact bucket (private, encrypted, versioned, TLS only; retained in prod), log group, circuit-breaker rollback. The task gets `ANTHROPIC_API_KEY` and `TEAMS_WEBHOOK_URL` from the secrets stack, with `NOTIFIER=teams`; dev sets `DATA_CLASS=synthetic` and `ALLOW_EXTERNAL_MODEL=true`, prod `DATA_CLASS=live` and `ALLOW_EXTERNAL_MODEL=false`; with a domain, sign-in settings from the identity stack turn on `AUTH_MODE=oidc` and the workflow API. CloudWatch alarms (5xx at the load balancer or the service, unhealthy targets for ten minutes, agent runs failing, Teams notifications failing for good) go to an SNS topic (encrypted with its own KMS key, TLS only) that emails `-c alarmEmail=...`. |
| `ai-sdlc-platform-secrets-<env>`  | Secrets Manager secrets `ai-sdlc-platform/<env>/anthropic-api-key` and `ai-sdlc-platform/<env>/teams-webhook-url`, retained on deletion. Separate and long-lived, so destroying the platform stack (pausing dev) keeps them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ai-sdlc-platform-identity-<env>` | Cognito user pool for sign-in (Essentials plan; retained and deletion-protected; admins create users; email sign-in; TOTP MFA required; 14-character password policy with history), one group per role (`requester`, `contributor`, `product-owner`, `auditor`, `platform-admin`), managed login on the prefix domain `ai-sdlc-platform-dev` (override with `-c cognitoDomainPrefix=...`), a confidential app client for the authorization code flow, and its secret in `ai-sdlc-platform/<env>/oidc-client-secret`. Separate and long-lived, so pausing dev keeps users ([ADR 0007](docs/decisions/0007-oidc-sign-in-cognito-for-now.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ai-sdlc-platform-github-oidc`    | GitHub OIDC provider and the deploy role (once per AWS account).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`<env>` is `platform-dev` or `platform-prod`, chosen with `-c platformEnv=...`. The domain comes from CDK context in `infra/cdk.json` (`domainName`, `hostedZoneId`), never from a lookup, so synth needs no AWS credentials: dev is served at `dev.<domainName>` and prod at `app.<domainName>`. Without those values synth still works over plain HTTP and warns, but the deploy workflow passes `-c requireDomain=true`, so a deploy without them fails. Dev uses one NAT gateway and one task; prod uses two of each and turns on Container Insights.

## First AWS deployment

These steps are done once by the owner. Claude Code cannot do them.

1. **Pick the account and region**, then configure the AWS CLI for it.
2. **Bootstrap CDK** in that account and region: `cd infra && npx cdk bootstrap`. The deploy role assumes the default `cdk-hnb659fds-*` bootstrap roles; if you bootstrap with a different qualifier, change `CDK_BOOTSTRAP_QUALIFIER` in `infra/lib/constants.js`.
3. **Deploy the OIDC stack** locally (the workflow cannot create its own role): `cd infra && npx cdk deploy ai-sdlc-platform-github-oidc`. The deploy role ARN is `arn:aws:iam::<account-id>:role/ai-sdlc-platform-github-deploy` (an IAM role ARN, not the stack's CloudFormation ARN). The role trusts the repo's OIDC subject prefix from `cdk.json` (`githubSubjectPrefix`). This repo uses GitHub's immutable subject claims, so the prefix includes owner and repo IDs (`repo:TsepoG@66557542/ai-sdlc-platform@1423470779`). For another repo, read its prefix with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` (field `sub_claim_prefix`) and pass `-c githubSubjectPrefix=<prefix>`.
4. **Create GitHub environments** `platform-dev` and `platform-prod` (Settings → Environments).
   - Set each environment's **deployment branches** to `main` only. The role trusts `<subject prefix>:environment:<name>`, so this policy is what keeps environment jobs on `main`.
   - Add required reviewers to `platform-prod`.
5. **Add variables to both environments:** `AWS_DEPLOY_ROLE_ARN` (from step 3) and `AWS_REGION`. Add the **repository** variable `ALARM_EMAIL` with the address the alarms should email; the deploy passes it as `-c alarmEmail=...`, so no address is kept in the repo. After the first deploy with it, AWS emails that address a subscription confirmation: click its link, or no alarm reaches you. Without the variable the alarms still exist, and nobody is told.
6. **Enable deploys:** add the **repository** variable `PLATFORM_DEPLOY_ENABLED` with the value `true` (Settings → Secrets and variables → Actions → Variables). Unless it is `true`, the deploy workflow skips every run; set it to `false` to pause deploys.
7. **Run the deploy.** Merging to `main` deploys `platform-dev` after CI passes. For prod, run the **Deploy platform** workflow manually and choose `platform-prod`. The workflow deploys the registry, builds and pushes the image tagged with the commit SHA, deploys the platform, then checks that `/health` reports that SHA.
8. **Set the model API key** once the secrets stack exists (the deploy workflow creates it):

   macOS or Linux:

   ```bash
   aws secretsmanager put-secret-value --secret-id ai-sdlc-platform/platform-dev/anthropic-api-key --secret-string file://$HOME/anthropic-key.txt --profile <your-admin-profile>
   ```

   Windows PowerShell:

   ```powershell
   $env:ANTHROPIC_API_KEY = (Get-Content "$HOME\anthropic-key.txt" -Raw).Trim()
   aws secretsmanager put-secret-value --secret-id ai-sdlc-platform/platform-dev/anthropic-api-key --secret-string $env:ANTHROPIC_API_KEY --profile <your-admin-profile>
   Remove-Item Env:ANTHROPIC_API_KEY
   ```

   `file://` (macOS or Linux) and `Get-Content` (PowerShell) read the key from the file, so it is never typed or kept in your shell history; PowerShell holds it in an environment variable for that one command and then removes it. A trailing newline in the file is harmless: the service trims the value. Use the AWS CLI profile you deploy with (for example `ai-sdlc-admin`), or leave out `--profile` if your default profile is that account. The service reads the secret at task start. On dev (`ALLOW_EXTERNAL_MODEL=true`, synthetic data only) a real key makes the Brief agent draft with Claude; until you put one in, the secret holds a generated placeholder and dev drafts with the stub. Prod keeps the model off until security signs off ([ADR 0009](docs/decisions/0009-real-model-on-dev-for-synthetic-data.md)).

   **Teams notifications.** Office 365 connectors in Teams are retired, so notifications go through a Teams workflow. In the Teams channel, open **Workflows**, choose the template **Post to a channel when a webhook request is received**, pick the team and channel, and copy the URL it shows. Save it in a file outside the repo (for example `~/teams-webhook-url.txt`) and put it in the secret the same way:

   ```bash
   aws secretsmanager put-secret-value --secret-id ai-sdlc-platform/platform-dev/teams-webhook-url --secret-string file://$HOME/teams-webhook-url.txt --profile <your-admin-profile>
   ```

   The service reads it at task start, so redeploy or restart the task afterwards. Until then the secret holds a generated placeholder and notifications go to the log. Each message is an Adaptive Card with the Initiative's key and title, what happened, the stage, who did it and a link into the platform; it never carries document content or feedback. The URL lets anyone post to the channel: keep it out of chat, tickets and logs.

9. **Create your user** once the identity stack exists (the deploy workflow creates it). Read the user pool ID from the stack's `UserPoolId` output, create the user (Cognito emails a temporary password; the username is the email address) and add it to the groups that give your roles:

   ```bash
   aws cloudformation describe-stacks --stack-name ai-sdlc-platform-identity-platform-dev --query "Stacks[0].Outputs" --profile <your-admin-profile>
   ```

   ```bash
   aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username you@example.com --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true "Name=name,Value=Your Name" --desired-delivery-mediums EMAIL --profile <your-admin-profile>
   ```

   ```bash
   for group in requester contributor product-owner auditor platform-admin; do aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username you@example.com --group-name "$group" --profile <your-admin-profile>; done
   ```

   On Windows PowerShell, run the last command once per group instead of the loop.

10. **Sign in** at `https://dev.<domainName>/`. Cognito asks you to set a new password, then to set up TOTP MFA: scan the QR code with an authenticator app and enter its code. Each later sign-in asks for the password and a code. Group changes apply at the next sign-in. A user in no group signs in but sees "No access". Other people get users the same way, with only the groups their roles need.

> **Warning:** the ALB is public. It serves HTTPS, and the workflow API and web app are behind Cognito sign-in with TOTP MFA; no real data may be used with the platform before security signs off.

### Current status: platform dev is running

`PLATFORM_DEPLOY_ENABLED` is `true`, so every merge to `main` deploys `platform-dev` after CI passes. Its smoke test runs over HTTPS (curl verifies the certificate) and checks `/health`, `/ready` (the database over TLS), `/stages` (eight stages), that a same-origin workflow call without a session returns 401 and one with no `Origin` returns 403 (the CSRF check), that `/auth/login` redirects to Cognito with this host's callback, that `/app/` serves the web app, and that plain HTTP answers with a 301 to the same path over HTTPS. From Phase 04 the dev task runs with `AUTH_MODE=oidc` and `WORKFLOW_API_ENABLED=true`, its issuer, client ID and sign-out URL from the identity stack, the client secret from `ai-sdlc-platform/<env>/oidc-client-secret`, `PUBLIC_BASE_URL=https://dev.<domainName>`, `TRUST_PROXY_HOPS=1` (the ALB), and from Phase 05 `DATA_CLASS=synthetic` with `ALLOW_EXTERNAL_MODEL=true`, so dev drafts with Claude once the key is in the secret (the stub until then). Dev was brought back with Phase 02 on 5 Dec 2026, now with the RDS database and S3 bucket, and Phase 03 was deployed on 11 Dec 2026 with the secrets stack; the service URL is now fixed at `https://dev.<domainName>`.

### Running the trial on dev

The MVP trial runs on dev with **synthetic requests only**: requests you write yourself for the trial, with no client, company or personal data ([docs/trial/README.md](docs/trial/README.md), [ADR 0009](docs/decisions/0009-real-model-on-dev-for-synthetic-data.md)). Prod stays off; a trial with real data waits for prod and security sign-off.

1. Put the Anthropic key in the secret (step 8). Keep the Anthropic credit small with auto-reload off. The banner "Dev: synthetic data only. Drafts are sent to Anthropic." shows once the real model is on.
2. Optionally set up Teams (step 8); without it, notifications go to the log.
3. Turn deploys on and merge (or run the deploy), sign in, and create each request with the tick box "This request contains no client, company or personal data." ticked; without it the request is refused.
4. Rate each draft on the Initiative page, and read the **Trial** page for ratings, edits, rounds of changes, time to approval, tokens and cost.
5. Pause dev between sessions (below) to keep the cost down.

To pause dev again to save cost: set `PLATFORM_DEPLOY_ENABLED` to `false`, then destroy the platform stack (`cd infra && npx cdk destroy ai-sdlc-platform-platform-dev -c platformEnv=platform-dev`). In dev the database and artifact bucket are destroyed with it; the registry stack, the secrets stack (with the API key), the identity stack (with its users), the GitHub OIDC stack and the CDK bootstrap remain. To bring it back, set the variable to `true` and merge to `main`.

**Cost note:** Cognito Essentials is free up to 10,000 monthly active users, so sign-in costs nothing at this scale; the client secret adds about $0.40/month and the hosted zone $0.50/month. RDS adds roughly $15–30/month to dev (single-AZ `db.t4g.micro`, 20 GB gp3, the secret); prod's multi-AZ instance costs about twice the instance price. S3 costs pennies at this scale. The four CloudWatch alarms cost about $0.50/month (standard alarms, one with two metrics); the alarm topic's KMS key $1/month (each yearly rotation adds $1/month, for the first two); the two log metric filters and SNS email nothing at this volume. Each agent run's tokens and cost show on the Initiative page and the Trial page; at the list prices in `config/models.yaml` a Brief should cost cents, but check the first real runs before relying on that. These are estimates: check current `af-south-1` prices before relying on them.

## CI

`ci.yml` runs on pull requests and on pushes to `main`: format check, lint, typecheck, unit tests with the 90% coverage threshold (together the same as `npm run verify`), `npm run audit`, `cdk synth`, then the SonarQube scan. The verify job runs the database tests against a PostgreSQL 17 service container. A second job builds the Docker image, runs it against the same kind of database and checks `/health`, `/ready`, that `/stages` lists the eight stages, and that the workflow routes are not registered. Add the repository secret `SONAR_TOKEN` and the repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` to enable the scan (SonarQube Cloud needs no host URL); until all three are set, CI prints a notice and skips it. For self-hosted SonarQube Server, also pass a `SONAR_HOST_URL` secret to the scan step and drop the organization argument.

## Placeholders to fill in

- GitHub secret `SONAR_TOKEN`, and repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY`.
- GitHub environment variables `AWS_DEPLOY_ROLE_ARN`, `AWS_REGION` (per environment).
- GitHub repository variable `ALARM_EMAIL` (who the CloudWatch alarms email).
- AWS account and region (supplied by your credentials; nothing is hard-coded).
- Secrets Manager `ai-sdlc-platform/<env>/anthropic-api-key` value (see step 8 above).
- Secrets Manager `ai-sdlc-platform/<env>/teams-webhook-url` value (see step 8 above).

## Working with Claude Code

Claude Code never merges, rebases, resets or tags, and never pushes to `main` or force-pushes; `.claude/settings.json` denies those commands and clears AI attribution. In interactive sessions the owner makes every commit and push. Unattended cloud sessions may commit to the phase branch, push it and open a draft PR, with every commit authored by the owner (CODING_PRINCIPLES.md section 8). See [CLAUDE.md](CLAUDE.md).
