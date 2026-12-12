# Phase 05 — Timeline, Teams and trial readiness

**Goal:** the MVP is complete and ready for the trial on dev. People can see
an Initiative's full history and check it hasn't been tampered with; Teams
tells them when something needs them; Claude really drafts on dev, for
anonymised or synthetic requests only; every MVP acceptance criterion is
proven by an automated test; and the trial can record how useful each draft
was.

**Size:** about 1.5 weeks, delivered as **small stacked PRs**.

**Read first:** `docs/design/core-design.md` §8, §9, §12 and §13,
`CODING_PRINCIPLES.md` §5, §8, §10 and §11, ADRs 0004–0008, and the Phase
03–04 code in `src/agents`, `src/initiatives`, `src/server`, `web/` and
`infra/lib`.

## Decisions already made (owner, 12 Dec 2026)

- **Prod stays off.** Platform prod is not deployed in this phase. Prod code
  must still synth and pass its tests, but nothing in this phase turns it on.
- **Dev stays a real dev environment.** No live data on dev, ever. Deleting
  the dev database when dev is paused is fine; no database retention work.
- **The MVP trial runs on dev**, with **5 anonymised past requests** (the owner
  anonymises them by hand) and synthetic requests. The trial with real
  requests waits for prod and security sign-off.
- **Real model on dev, for anonymised or synthetic data only.** A new,
  explicit setting allows it on `platform-dev`. It stays impossible in
  `platform-prod` until security signs off (a later ADR). Record as **ADR
  0009**.
- Separation of duties stays `off` (ADR 0006).

## How this phase is delivered

As in Phases 03–04 (`CODING_PRINCIPLES.md` §8): stacked PRs of about 300–400
changed lines, tests included, green CI on each, merged in order with "Create
a merge commit", each starting with **In plain words**. Suggested split
(adjust in the plan if a PR would go well over 400 lines):

| PR  | Branch                       | Contents                                                                                       |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | `docs/phase-05`              | This phase file (unchanged, then Prettier-only if needed), ADR 0009                            |
| 2   | `feat/p05-dev-model-switch`  | Section A: the data-class setting, real model on dev, banner, create-form confirmation, infra  |
| 3   | `feat/p05-reopen-approved`   | Section B: editing an approved artifact creates a new version and reopens review               |
| 4   | `feat/p05-timeline`          | Section C: timeline API and screen, chain verification, agent run details                      |
| 5   | `feat/p05-teams`             | Section D: Teams adapter, notification jobs, secret, config                                    |
| 6   | `feat/p05-trial-feedback`    | Section E: draft rating, trial summary, trial guide                                            |
| 7   | `feat/p05-brief-tuning`      | Section F: Brief prompt v2 and the review leftovers                                            |
| 8   | `feat/p05-e2e`               | Section G: browser end-to-end tests in CI covering every MVP acceptance criterion              |
| 9   | `feat/p05-ops`               | Section H: alarms, prod synth check, README, `CLAUDE.md`, roadmap, core-design updates         |

**Deploys:** the owner keeps `PLATFORM_DEPLOY_ENABLED=false` while merging and
turns it on for the last PR (or runs the deploy by hand). Every PR must still
be safe to deploy on its own.

## In scope

### A. Real model on dev for anonymised data (PR 2)

- New setting **`DATA_CLASS`**: `synthetic` (default) or `live`. It declares
  what data an environment may hold. `platform-dev` is always `synthetic`.
- `ALLOW_EXTERNAL_MODEL=true` is allowed when **either** `PLATFORM_ENV` is
  `local`/`test` (as today) **or** `PLATFORM_ENV=platform-dev` with
  `DATA_CLASS=synthetic`. It stays refused for `platform-prod` and for
  `DATA_CLASS=live`, whatever `NODE_ENV` is (tests for every combination).
  Today's `NODE_ENV=production` refusal is replaced by this rule, because the
  dev container also runs with `NODE_ENV=production`.
- Platform stack: dev sets `DATA_CLASS=synthetic` and
  `ALLOW_EXTERNAL_MODEL=true`; prod sets `DATA_CLASS=live` and
  `ALLOW_EXTERNAL_MODEL=false` (assertion tests). The key comes from the
  existing secret.
- If the key secret still holds the placeholder, the service must start and
  fall back to the stub, logging a clear warning once (never the value). A
  failing agent run because of a bad key must pause the step, as today.
- **Web app on dev:** a banner on every page: "Dev: synthetic or anonymised
  data only. Drafts are sent to Anthropic." The New request form requires a
  tick box, "This request contains no live or personal data", before it can
  be submitted; the server requires it too (`dataConfirmed: true`) whenever
  `DATA_CLASS=synthetic` and the external model is on, and records it in the
  `initiative.created` audit event.
- ADR 0009: why, the rule, what security sign-off would change later.

### B. Editing an approved artifact reopens review (PR 3)

MVP acceptance criterion; today saving a version on an approved stage run is
refused.

- Saving a version of an artifact whose stage run is **approved** starts a
  **new attempt** of that stage run (attempt + 1), carrying over the latest
  version of every output and marking the new version's artifact as edited.
  The new attempt starts at the first **non-agent** step (no re-draft), so the
  person can submit the edited package for approval again.
- The previous attempt stays approved in history; the Initiative's current
  stage moves back to that stage. Downstream stages, when they exist, get
  `upstream_changed` (Phase 01 rule); in the MVP there are none, but the rule
  is called and tested.
- One audit event, `stage_run.reopened`, with who, which artifact and which
  version.
- The web app's Version page offers **Edit** on approved artifacts with a
  warning: "Saving reopens review of this stage."

### C. Timeline (PR 4)

- `GET /initiatives/:id/timeline` already returns events. Add paging, and
  **`GET /initiatives/:id/timeline/verify`**, which runs `verifyAuditChain`
  for that Initiative's events and returns `{ ok, checked, firstBreak? }`.
- **Timeline screen** on the Initiative page: newest first; each event in
  plain words ("Tsepo approved the Brief package (hash 3f2a…)", "Agent drafted
  4 documents"), with time, actor name or "agent", and an expandable details
  section (IDs, hashes; never secrets or full content). A **Verify history**
  button shows "History intact: 42 events checked" or the first break.
- **Agent run details:** for each run, provider, model, template version,
  tokens, cost, duration and status (MVP acceptance criterion), on the
  Initiative page and in the timeline.
- `auditor` can see every Initiative's timeline (read-only, as today).

### D. MS Teams notifications (PR 5)

- Adapter in `src/integrations/teams/` (the only place that knows Teams'
  format), behind a small vendor-neutral `Notifier` contract
  (`notify({ kind, initiative, link, … })`), like the AI layer. A `log`
  notifier is the default.
- Transport: an HTTPS webhook URL from a **Teams workflow** ("Post to a
  channel when a webhook request is received"), posting an Adaptive Card.
  Read current Microsoft docs; don't rely on the retired Office 365
  connectors.
- Notifications are **outbox jobs** queued in the same transaction as the
  event that causes them, so a failed post never loses or blocks the work.
  Retries with backoff; a permanent failure is logged and audited, nothing
  else breaks.
- Events: approval needed (gate opened), draft ready (agent succeeded),
  drafting paused (agent failed), decision made (approved, changes requested,
  rejected), stage reopened.
- **Card content:** Initiative key and title, what happened, who, and a link
  to the page. **No artifact content, no notes, no feedback text.**
- Config: `NOTIFIER=log|teams`, `TEAMS_WEBHOOK_URL` (secret, from a new entry
  in the secrets stack with a placeholder; never logged). Unset or
  placeholder → `log`, with one warning.
- Tests: adapter with a fake HTTP server; job retries; no content leaks into
  the card (tested).

### E. Trial feedback (PR 6)

- On each agent-drafted package, the product owner can **rate the draft**:
  "Useful starting point", "Partly useful" or "Not useful", plus an optional
  comment. Stored against the agent run, one rating per person per run,
  changeable; audited.
- **`GET /trial/summary`** (product-owner or auditor): per Initiative, the
  rating, number of human edits before approval, rounds of changes, time from
  request to approval, tokens and cost. A simple **Trial** page shows it.
- **`docs/trial/README.md`:** how to anonymise a past request (remove names,
  clients, systems, figures, anything identifying; keep the shape and the
  problem), a checklist to tick before pasting, how to run the 5 requests, and
  what "pass" means (at least 3 of 5 rated useful, core-design §12).

### F. Brief prompt v2 and leftovers (PR 7)

- `config/templates/brief/v2/` (v1 stays; routing selects v2):
  1. **Testable hypothesis:** "We believe [change] for [users] will [outcome],
     measured by [measure]."
  2. **Business rules are not NFRs:** rules such as "expires after 7 days" go
     to a new `businessRules` list (rendered in the feature hypothesis), not
     the NFRs.
  3. **Context from config:** a `config/context.yaml` with organisation
     region and regulations (for example South Africa, POPIA) passed to the
     prompt as data, so NFRs name the real regime.
  Schema, rubric and rendering updated; v1 tests kept; the drift test covers
  v2.
- Phase 03 review leftovers: don't pass `tools` through in
  `src/agents/tool-loop.js` (strip it from the provider call); make
  `failAgentRun` keep the original error if recording the failure also fails;
  fix the README's PowerShell `put-secret-value` example
  (`$env:ANTHROPIC_API_KEY`, `--profile`); bring the README's separation of
  duties text in line with ADR 0006.

### G. End-to-end tests (PR 8)

- Playwright (Chromium only) against a local stack in CI: PostgreSQL service
  container, the built server with `AUTH_MODE=dev-headers` and the dev sign-in
  form, the stub provider, the `log` notifier. Runs in `ci.yml` as its own
  job; add it to the required checks only after the owner agrees (note it in
  the PR).
- One test per MVP acceptance criterion (core-design §12), named after it:
  1. create → draft → edit → approve in the browser;
  2. editing an approved version creates a new version and reopens review;
  3. a decision with a stale package hash is refused, and the UI says so;
  4. with `SEPARATION_OF_DUTIES=editors`, the package author can't approve;
  5. every action appears in the timeline, and **Verify history** passes;
  6. each agent run shows provider, model, template version and cost;
  7. swapping the stub for another provider is config only (server-level
     test with a fake provider route, since e2e uses the stub).
- Plus: sign-in required; a user without a role sees "no access"; rating a
  draft appears on the Trial page.
- E2E tests don't count towards unit coverage and need no coverage
  exclusions.

### H. Operations and docs (PR 9)

- CloudWatch alarms on dev, sent to an SNS topic with the owner's email
  (from CDK context, not hard-coded): ALB 5xx, unhealthy targets, agent runs
  failing, Teams notifications failing permanently. Keep the cost to cents.
- **Prod stays off but ready:** prod (identity, HTTPS for `app.<domain>`,
  `DATA_CLASS=live`, `ALLOW_EXTERNAL_MODEL=false`, retained and
  deletion-protected database) synths, and its assertion tests pass. No prod
  deploy, no change to the prod environment's approval rule.
- README (trial setup, Teams setup, real model on dev, costs), `CLAUDE.md`,
  `docs/phases/ROADMAP.md` (Phase 05 done; trial on dev; prod later),
  `core-design.md` §12 (trial on dev with anonymised requests; real-data
  trial after prod) and §13 (updated open questions).

## Dependencies

Expected: `@playwright/test` (dev only). Teams needs no SDK (plain `fetch`).
Justify anything else.

## Out of scope

Turning on prod; live data anywhere; company SSO; comments on versions;
Jira/Confluence; SLA escalation and reminders; a second model provider;
model-graded rubrics.

## Acceptance criteria

- [ ] On dev, with the key in the secret, creating a request (with the
      confirmation ticked) produces a real Claude draft; without the tick, the
      request is refused.
- [ ] `ALLOW_EXTERNAL_MODEL=true` is refused for `platform-prod` and for
      `DATA_CLASS=live` (tested for every combination).
- [ ] Editing an approved artifact creates a new version and reopens review.
- [ ] The timeline shows every action in plain words, and Verify history
      confirms the hash chain.
- [ ] Each agent run shows provider, model, template version, tokens and cost.
- [ ] With a Teams webhook set, the five notification kinds arrive in the
      channel with a link and no document content; without one, nothing
      breaks.
- [ ] The product owner can rate drafts; the Trial page summarises them.
- [ ] Brief template v2 is live, with the three improvements; v1 still
      loads.
- [ ] Every MVP acceptance criterion has a passing automated test.
- [ ] Prod synths and passes its tests; nothing deploys it.
- [ ] `npm run verify` and `npm run audit` pass; coverage ≥ 90% for server and
      web; SonarCloud green.
- [ ] Delivered as stacked PRs, each with "In plain words".

## Owner tasks

**Before or during the phase**

1. Put the Anthropic key into `ai-sdlc-platform/platform-dev/anthropic-api-key`
   (README command). Keep the Anthropic credit small with auto-reload off.
2. **Teams (optional):** check whether you're allowed to post from this
   platform into a company Teams channel. If yes, create a channel workflow
   ("Post to a channel when a webhook request is received"), copy the URL and
   put it in the new secret (README command). If not, skip it; the `log`
   notifier is used.
3. Pick 5 past requests and anonymise them **by hand**, following
   `docs/trial/README.md`. Don't paste originals into any AI tool.

**After the PRs merge**

1. Turn deploys on, deploy, sign in, run one synthetic request end to end.
2. Run the trial over about two weeks, switching dev on only when you use it.
3. Rate each draft; read the Trial page; decide MVP sign-off.
