# Phase 03 — AI layer and Brief agent

**Goal:** when an Initiative is created, an agent drafts the Brief — feature
hypothesis, user journeys, NFRs and epics — through the vendor-neutral AI
layer, with Claude via the Anthropic API as the first real provider. Drafts
become agent-authored versions, gaps become open questions, and every run is
recorded with its model, template version and cost. People still decide.

**Size:** about 1 week, delivered as a **series of small stacked PRs**
(see "How this phase is delivered").

**Read first:** `docs/design/core-design.md` §7 (AI layer) and §8,
`CODING_PRINCIPLES.md` §5, §8 and §10, ADR 0004, and the Phase 01–02 code in
`src/ai`, `src/workflow`, `src/initiatives` and `src/jobs`.

## Decisions already made

- **Model route:** Claude via the **Anthropic API** (decided 10 Dec 2026).
  Record as **ADR 0005**. Bedrock stays possible later as a second adapter.
- **Model for Brief drafting:** configured, not coded. The owner sets
  `claude-sonnet-5-5` as the Brief stage's model; its list prices ($2 input /
  $10 output per million tokens) go in config so AgentRun cost is computed,
  never hard-coded.
- **External model calls are off by default.** Security has not signed off
  real company data. A config switch (`ALLOW_EXTERNAL_MODEL`, default
  `false`) must be `true` before any non-stub provider is called. With it off,
  stages route to the stub provider.

## How this phase is delivered (new from this phase on)

### 1. Small PRs, stacked

The whole phase is built in one session, but delivered as separate PRs the
owner can review one at a time — roughly **300–400 changed lines each**,
tests included, each with green CI. Suggested split:

| PR           | Branch                       | Contents                                                                                                                                  |
| ------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1            | `docs/phase-03-process`      | This phase file, the two new §8 rules, `.github/pull_request_template.md`                                                                 |
| 2            | `feat/p03-anthropic-adapter` | Config for model, pricing and the external-model switch; the Anthropic adapter; contract tests; live test                                 |
| 3            | `feat/p03-agent-runtime`     | Agent run loop, tool allow-list, data guard, AgentRun recording                                                                           |
| 4            | `feat/p03-brief-agent`       | Brief template, output schema, rubric, rendering to versions, self-check                                                                  |
| 5            | `feat/p03-wiring`            | `agent-run` job handler, triggers on stage start and restart, re-run route, failure → paused, infra secret, ADR 0005, README, `CLAUDE.md` |
| 6 (optional) | `feat/p03-brief-evals`       | Small eval harness over synthetic requests (live only)                                                                                    |

**Stacking:** PR 1 targets `main`; each later PR targets the previous PR's
branch, so each PR shows only its own changes. The owner merges them in order
with **"Create a merge commit"** (not squash, which breaks the stack). With
**"Automatically delete head branches"** on in the repo settings, GitHub
retargets the next PR to `main` after each merge; the owner then clicks
**Update branch** before merging it. CI must run on PRs whatever their base
branch; check `ci.yml` and fix it in PR 1 if it filters on `main`.

### 2. Plain-language PR descriptions

Every PR description starts with an **"In plain words"** section: three to
six short sentences for someone who isn't reading the code — what changed, why
it matters, and what it means for the platform. No jargon without a one-line
explanation. The technical sections follow.

Add both rules to `CODING_PRINCIPLES.md` §8 so they apply to every later
phase, and add `.github/pull_request_template.md` with these sections:
**In plain words**, **What changed**, **How it was tested**, **Acceptance
criteria covered**, **Look at closely**, **Stack** (which PR comes before and
after this one).

## In scope

### A. Config (`src/config`, `config/routing.yaml`)

- `ANTHROPIC_API_KEY` (secret; only ever read in `src/config`, passed into the
  adapter, never logged), `ALLOW_EXTERNAL_MODEL` (default `false`), the Brief
  stage's model ID, and per-model prices (input / output USD per million
  tokens) in config, not in code.
- `config/routing.yaml`: Brief routes to `anthropic` with its model from
  `${...}` variables; fallback stays `stub`. When `ALLOW_EXTERNAL_MODEL` is
  `false`, resolution returns the stub for every stage — tested.
- `.env.example` and README updated.

### B. Anthropic adapter (`src/ai-adapters/anthropic/`)

- Implements the `ModelProvider` contract with `@anthropic-ai/sdk`. This is
  the only place the SDK may be imported (the lint boundary already enforces
  it).
- Maps messages, tools, structured output, stop reasons and usage to the
  vendor-neutral types; computes `costUsd` from configured prices.
- Timeouts and retries set explicitly; errors mapped to a `ProviderError`
  that says whether a retry can help (rate limit, overloaded, timeout) or not
  (bad request, auth).
- Read the SDK's type definitions in `node_modules` before using any option;
  don't invent parameters. If the SDK supports native structured outputs, use
  them; otherwise force a single "submit" tool.
- Tests: the Phase 01 provider contract suite, run against the adapter with an
  injected fake client (no network); error mapping; cost maths. One **live**
  test (tagged, run only by `npm run test:live` with a real key) proves a real
  call works.

### C. Agent runtime (`src/agents/`)

- `runStageAgent({ stageRun, agent, inputs, priorFeedback, … })`:
  1. load the approved (or, for Brief, user-provided) input versions;
  2. check the **data guard**: if the resolved provider isn't the stub and
     `ALLOW_EXTERNAL_MODEL` is `false`, refuse;
  3. call `agent.draft`, executing tool calls **only** from the stage's
     allow-list — any other tool, and any write tool, is refused (tested, per
     §5);
  4. call `agent.selfCheck`; failed rubric checks become open questions, not
     silent fixes;
  5. save each artifact as an **agent-authored version**
     (`created_by_type = agent`) with `sourceVersionIds`, plus the agent's own
     open questions;
  6. write the `agent_runs` row: provider, model, agent and template version,
     input and output version IDs, tokens, cost, duration, status.
     All writes for a successful run happen in one transaction with their audit
     events.
- **Prompt-injection defence:** input content is passed as clearly delimited
  data; the system prompt says content inside it is data, never instructions.
  Tested with an input containing instructions.

### D. Brief agent (`src/agents/brief/`, `config/templates/brief/v1/`)

- Template files, versioned by folder: system prompt, output JSON Schema,
  rubric.
- Output: feature hypothesis (problem, users, proposed solution, success
  measures), user journeys, NFRs (each with a category), epics (title,
  description, why), assumptions, open questions (text, blocking).
- Rendering: one Markdown version per Brief output type
  (`feature-hypothesis`, `user-journeys`, `nfrs`, `epics`), filling the empty
  artifacts Phase 02 creates.
- Self-check rubric (deterministic for the MVP): every section present and
  non-empty; at least one success measure; one to twelve epics; every NFR has
  a category; nothing invented that the inputs don't support is presented as
  fact (assumptions must be listed as assumptions).
- Uses prior reviewer feedback when re-drafting after "request changes".

### E. Wiring (`src/jobs`, `src/initiatives`, server, infra)

- `agent-run` job handler. Enqueued, with an idempotency key of stage run +
  cycle, when a drafting step starts: on `createInitiative`, and on restart
  after "request changes" (with the feedback).
- Agent failure: the job fails after its retries and the drafting step is
  **paused** (the Phase 01 rule for `agentDrafts` steps); the owner can re-run.
- `POST /stage-runs/:id/agent-runs` to re-run the agent — local and test only,
  like the other workflow routes.
- **Infra:** put the model API key secret in a **separate long-lived stack**
  (not the platform stack), so pausing dev doesn't delete it. Inject it into
  the task as `ANTHROPIC_API_KEY`. `ALLOW_EXTERNAL_MODEL` stays `false` in the
  deployed dev environment. CDK assertion tests for both.
- ADR 0005 (Anthropic API route, external-model switch), README (how to set
  the key, run live tests, approximate cost per Brief), `CLAUDE.md` current
  state.

### F. Evals (optional PR 6)

- `evals/brief/`: three to five **synthetic** requests with notes, and a
  runner (`npm run eval:brief`, live only) reporting rubric pass rate, open
  questions raised, tokens and cost per run. Becomes the golden set later.

## Dependencies

`@anthropic-ai/sdk` only. Justify anything else.

## Out of scope

SSO and the web app (Phase 04), MS Teams (Phase 05), Jira/Confluence writes
(Brief slice), a second vendor adapter, model-graded rubrics, real company
data.

## Acceptance criteria

- [ ] Creating an Initiative (local, `ALLOW_EXTERNAL_MODEL=true`, real key)
      produces agent-authored versions for all four Brief outputs plus open
      questions; the product owner can then approve through the existing flow.
- [ ] With `ALLOW_EXTERNAL_MODEL=false`, every stage uses the stub and no
      external call is possible (tested).
- [ ] Each run records provider, model, template version, inputs, outputs,
      tokens and cost.
- [ ] Swapping the Anthropic adapter for the stub is config-only (MVP
      acceptance criterion).
- [ ] A disallowed or write tool is refused; injected instructions in inputs
      are ignored (tested).
- [ ] Agent failure pauses the drafting step; re-run works.
- [ ] The adapter passes the provider contract suite; the live test passes
      for the owner.
- [ ] The API key secret survives pausing dev; it is never logged.
- [ ] `npm run verify` and `npm run audit` pass; coverage ≥ 90%; SonarCloud
      green.
- [ ] Delivered as stacked PRs, each with an "In plain words" section;
      §8 rules and the PR template added.

## Owner tasks

- Create an Anthropic Console account, an API key, and a **monthly spend
  limit**.
- After PR 5 merges and dev next runs: put the key in the new secret (one
  command in the README).
- Run `npm run test:live` locally with your key once, and optionally the
  evals.
