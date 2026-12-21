# Phase roadmap

Each phase gets its own detailed file (`docs/phases/NN-name.md`) written at
the start of that phase, so it can use what earlier phases taught. Phases 00
and 01 are detailed. One branch and one PR per phase (or smaller).

## Groundwork and MVP (to 12 Feb 2027)

| Phase                         | Dates                     | Scope                                                                                                                                                                                                                                                                 | Done when                                                                                                                   |
| ----------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 00 Foundation                 | Done (Nov 2026)           | Tooling, config/errors/logger, Fastify `/health`, Docker, CDK (registry, ECS, OIDC), CI + deploy workflows                                                                                                                                                            | Hello-world deployed to platform dev; `verify` green                                                                        |
| 01 Core rules                 | Done (27 Nov 2026)        | `config/stages/*.yaml` for all 7 stages (only Brief enabled) + Zod validation; pure step sequencing (`nextMove`, conditions, rework, restart); content and package hashing; separation of duties; `src/ai` contracts as JSDoc typedefs; routing config; stub provider | Rule tests cover approve, changes, reject, stale hash, skipped conditional steps, Test-stage deploy → test → sign-off order |
| 02 Persistence and workflow   | Done (5 Dec 2026)         | RDS schema and migrations, S3 content store, immutable versions, review packages, audit log with hash chain, Temporal workflows driving the pure rules                                                                                                                | API creates an Initiative and walks a Brief through draft → approve against a real database                                 |
| — Year-end break              | 19 Dec 2026 – 10 Jan 2027 | No planned work                                                                                                                                                                                                                                                       |                                                                                                                             |
| 03 AI layer and Brief agent   | Done (11 Dec 2026)        | Claude adapter in `src/ai-adapters/anthropic`, agent run loop with read-only tool allow-list, Brief template and rubric, AgentRun cost recording                                                                                                                      | Agent drafts a Brief with open questions from a sample request; stub swap is config-only                                    |
| 04 SSO and web app            | Done (12 Dec 2026)        | SSO + roles from IdP groups; inbox, version view and diff, edit as new version, questions, decisions                                                                                                                                                                  | Full loop works in the browser                                                                                              |
| 05 Timeline, Teams, hardening | Done (Dec 2026)           | Audit timeline UI, MS Teams notifications, end-to-end tests, reopening approved stages, trial feedback, Brief template v2, real model on dev for synthetic data, alarms; prod synthesised but not deployed                                                            | All MVP acceptance criteria automated and green in dev                                                                      |
| — MVP trial                   | 1 – 12 Feb 2027           | Product owner runs 5 synthetic requests on dev (docs/trial/README.md); fixes. Prod deploy and a real-data trial come later                                                                                                                                            | MVP signed off                                                                                                              |

## Stage slices (from 15 Feb 2027)

01 Brief (full) → 02 Requirements analysis → 03 UX design → 04 Tech design + TDF →
05 Work breakdown → 06 Build → 07 Deploy → 08 Test → hardening, with all eight
stages live around mid-August 2027. Requirements analysis became its own stage
on 21 Dec 2026 (ADR 0010). Each slice: detailed stage design →
agent, template and integrations → real use by the pilot team → refine. See
`docs/design/core-design.md`.
