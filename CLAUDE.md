# CLAUDE.md

Context for Claude Code in this repository. Read this first, then
`CODING_PRINCIPLES.md`, then the current phase file.

## What we're building

An internal **AI-assisted SDLC platform**. For each Initiative (a feature or
change request), a stage-specific AI agent drafts the artifacts for that
stage, and a named human approves the exact version before work moves on.

Eight stages: **Brief → Requirements analysis → UX design → Tech design → Work
breakdown → Build → Deploy → Test** (Requirements analysis since 21 Dec 2026,
ADR 0010). The Test stage runs deploy → test → sign-off for SIT, then UAT, then
preprod when required. Production deployment is out of scope.

Existing tools stay the systems of record: **Jira, Confluence, Figma, GitHub**.
The platform runs on **AWS**, uses **GitHub Actions** for CI/CD and **MS Teams**
for notifications. The AI layer is **vendor-neutral**: Claude and Claude Code
are the first adapters, and other vendors must be pluggable without changing
the workflow.

## Where things are

| Need                                         | Read                             |
| -------------------------------------------- | -------------------------------- |
| How to write code here                       | `CODING_PRINCIPLES.md` (binding) |
| Architecture, domain model, rules, MVP scope | `docs/design/core-design.md`     |
| What to build now                            | `docs/phases/<current phase>.md` |
| Order of phases                              | `docs/phases/ROADMAP.md`         |
| Decisions already made                       | `docs/decisions/`                |

Precedence when documents disagree: **owner's instruction in chat >
CODING_PRINCIPLES.md > phase file > core-design.md**. On any real conflict,
stop and ask rather than choosing.

## Current state

- **Phase:** 05 — timeline, Teams and hardening is built (stacked draft PRs
  from #34); next is the MVP trial on dev, then the stage slices (see
  `docs/phases/ROADMAP.md`).
- **MVP target:** core platform + basic Brief agent, signed off around
  12 February 2027.
- **Phase 00 is done.** The pipeline deployed platform dev successfully.
- **Phase 01 is done** (PR #7, merged 27 Nov 2026): stage config, pure workflow
  rules, AI contracts, routing and the stub provider, `GET /stages`. Its last
  check, `GET /stages` on dev, passed on 5 Dec 2026.
- **Phase 02 is done** (PR #11, merged 5 Dec 2026; follow-ups #12 dependency
  audit, #13 deploy smoke test): PostgreSQL schema and migrations, immutable
  versions, hash-bound decisions, hash-chained audit, outbox job worker, S3
  content store, local-only workflow API. Dev deploy passed: `/health`,
  `/ready` (RDS over TLS), seven stages on `/stages`, workflow routes 404.
- **Phase 03 is done** (stacked PRs #15–#19, merged 11 Dec 2026): Anthropic
  adapter behind `ALLOW_EXTERNAL_MODEL`, agent runtime with a read-only tool
  allow-list and data guard, Brief agent with its v1 template and rubric,
  agent-run jobs, the secrets stack for the API key, and the
  `SEPARATION_OF_DUTIES` setting. Deployed to dev on 11 Dec 2026 (smoke test
  passed); external models stay off there. Owner follow-ups: run
  `npm run test:live` once with a real key and check token use per Brief, and
  put the key in `ai-sdlc-platform/platform-dev/anthropic-api-key`.
- **Phase 04 is done** (stacked PRs #21–#31, merged 12 Dec 2026; follow-up
  #32 smoke-test fix): HTTPS on `dev.<domain>`, the Cognito identity stack
  (TOTP MFA required), server-side sessions with CSRF checks and security
  headers, OIDC sign-in, roles from groups, the permission matrix
  (`config/permissions.yaml`) on every workflow call, read routes, and the web
  app under `/app/` for the Brief loop. Deployed to dev on 12 Dec 2026 with
  sign-in and the workflow API on; the smoke test passed. Owner follow-ups:
  create your Cognito user, add it to the five groups, set up TOTP, and walk
  the Brief loop in the browser (README steps 9–10).
- **Phase 05** (`docs/phases/05-timeline-teams-and-trial-readiness.md`, stacked PRs
  #34–#46): `DATA_CLASS` with the real model on dev for synthetic data only
  (ADR 0009) and a confirmation tick box per request; reopening an approved
  stage by editing; the timeline with Verify history and the agent runs
  panel; Teams notifications through a channel workflow (`NOTIFIER`,
  secret `ai-sdlc-platform/<env>/teams-webhook-url`); draft ratings and the
  Trial page; Brief template v2 with organisation context; Playwright tests
  for every MVP acceptance criterion (the `e2e` CI job); CloudWatch alarms
  emailing the `ALARM_EMAIL` repository variable; prod synthesised and tested,
  not deployed. Owner follow-ups: the Anthropic key, the Teams URL (optional),
  `ALARM_EMAIL` and its SNS confirmation, then the trial
  (`docs/trial/README.md`).
- **Platform dev is running** (`PLATFORM_DEPLOY_ENABLED=true`): merges to
  `main` deploy it, and the deploy smoke test checks `/health`, `/ready`,
  `/stages`, that a same-origin workflow call without a session returns 401
  and one without `Origin` returns 403 (CSRF), that `/auth/login` redirects
  to Cognito, that `/app/` serves the web app, and that HTTP redirects to
  HTTPS. Dev runs `AUTH_MODE=oidc` with the workflow API on. RDS adds roughly
  $15–30/month. To pause it again, set `PLATFORM_DEPLOY_ENABLED=false` and
  destroy the platform stack (the database is destroyed with it in dev; the
  identity stack and its users stay).
- **Settled:**
  - API framework: Fastify (ADR 0002, accepted).
  - Stage configuration as YAML files in the repo (ADR 0003, accepted).
  - Workflow state in PostgreSQL, no workflow engine for the MVP (ADR 0004,
    accepted). Required before prod and real data: separate migration-owner
    and application database roles.
  - Database: RDS for PostgreSQL 17. Tests need a PostgreSQL too
    (`docker compose up -d`, `TEST_DATABASE_URL`).
  - Code quality: SonarQube Cloud, project key `TsepoG_ai-sdlc-platform`.
  - AWS region: `af-south-1`.
  - AI: Anthropic API adapter first, behind `ALLOW_EXTERNAL_MODEL` (default
    `false`) — ADR 0005. Config refuses it for `platform-prod` and for
    `DATA_CLASS=live`; dev runs `DATA_CLASS=synthetic` with it on, for
    requests the owner writes with no client, company or personal data
    (ADR 0009). Allowing it with real data needs security sign-off. The key
    lives in the long-lived `ai-sdlc-platform-secrets-<env>` stack.
  - Sign-in: OIDC through a Cognito user pool for now (ADR 0007), TOTP MFA
    required, server-side sessions; the web app is served by the API under
    `/app/` (ADR 0008). Permissions are `config/permissions.yaml`.
  - Requirements analysis is its own stage between Brief and UX design
    (ADR 0010, owner's decision of 21 Dec 2026), configured but disabled until
    its slice; its approver (product owner) is interim.
  - Separation of duties is a setting, `SEPARATION_OF_DUTIES`
    (`off` | `editors` | `editors-and-submitters`), default `off` for now
    (owner's decision, ADR 0006). The role check always applies, and the
    decision audit event records whether the decider edited or submitted the
    package. Supplying a source version never counts as editing.

## Non-negotiables (summary — details in CODING_PRINCIPLES.md §10)

1. **Stages are configuration** (`config/stages/*.yaml`); the engine never
   branches on a stage key.
2. **Approval binds to a content hash**; stale decisions are refused.
3. **Versions are immutable** once submitted.
4. **Agents draft, people decide** — no agent approves, merges, deploys or
   writes to a system of record.
5. **AI vendor SDKs only in `src/ai-adapters/<vendor>/`**; everything else uses
   `src/ai` contracts. Lint-enforced.
6. **Downstream writes only from approved versions**, via the outbox.
7. **Everything auditable**, append-only and hash-chained.
8. Call the company frontend application the **"frontend app" / "frontend
   repo"** — no internal abbreviations.

## How to work

- **Never commit, push, merge, rebase, reset or tag.** Stop at each natural
  stopping point, summarise the change, and propose a Conventional Commit
  message (no AI attribution).
- Unattended cloud sessions have a narrow exception, and every commit must be
  authored by the owner: see `CODING_PRINCIPLES.md` §8.
- Start each phase on a new branch from the latest `origin/main`
  (`git fetch origin`, then `git switch -c <branch> --no-track origin/main`).
  The first push of a branch uses `git push -u origin <branch>`.
- When the phase is done and the owner has pushed the branch, open the PR with
  `gh pr create --base main` using the phase's PR description. Never merge it.
- Plan first: list the files you'll create or change and the tests you'll
  write. Wait for the owner's go-ahead on the plan at the start of a phase.
- Implement in small steps; run `npm run verify` after each meaningful step.
- Read official docs or type definitions before using an unfamiliar API
  (Fastify, AWS CDK, Zod, Vitest, GitHub Actions, Anthropic SDK). Don't invent
  options.
- If something is ambiguous or blocked (missing credentials, an open question
  below), stop and report it. Don't guess and don't work around it.
- Keep `README.md` and `.env.example` in step with the code.
- Never put real company data into tests, fixtures or model calls. Use
  synthetic data until security signs off the model provider route.

## Commands

```bash
npm ci
docker compose up -d  # local PostgreSQL 17 (tests need it)
npm run verify        # format check, lint, typecheck, tests with coverage (needs TEST_DATABASE_URL)
npm run audit         # npm audit --audit-level=high
npm test              # tests only
cd infra && npx cdk synth
```

## Layout (target)

```
src/
  config/        env loading + validation (only place reading process.env)
  errors/        AppError subclasses
  logger/        structured JSON logger
  server/        Fastify app + routes
  stages/        stage config loading + validation        (phase 01)
  workflow/      pure sequencing, hashing, duties rules     (phase 01)
  ai/            ModelProvider / CodingAgent / StageAgent contracts, routing, stub (phase 01)
  db/            pg pool, transactions, migration runner                  (phase 02)
  content/       content-addressed store: local filesystem or S3          (phase 02)
  audit/         hash-chained audit events and chain verification         (phase 02)
  initiatives/   workflow services: create, versions, packages, decide    (phase 02)
  jobs/          outbox job worker                                        (phase 02)
  ai-adapters/   vendor adapters, e.g. anthropic/ — the only vendor SDK imports (phase 03)
test/            mirrors src/; database tests use TEST_DATABASE_URL
migrations/      numbered SQL migrations, applied at startup
certs/           RDS CA bundle shipped in the image
config/
  stages/        01-brief.yaml … 08-test.yaml
  routing.yaml   provider + model per stage
  templates/     versioned prompt templates and rubrics
infra/           AWS CDK (JavaScript)
docs/
  design/  phases/  decisions/
```

## Open questions (don't resolve these yourself)

- Model provider route: Anthropic API directly, or Claude via Amazon Bedrock.
- Company IdP for SSO. Cognito is the provider for now (ADR 0007); the
  group-to-role mapping is `ROLE_GROUP_MAP`, one group per role.
- Durable workflow engine for the Build slice: Step Functions or Temporal
  (ADR 0004 defers it; the MVP keeps workflow state in PostgreSQL).
