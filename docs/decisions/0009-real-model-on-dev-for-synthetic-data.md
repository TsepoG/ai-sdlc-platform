# 0009. The real model on platform dev, for synthetic data only

**Status:** Accepted (2026-12-12), owner's decision. Revisit when security signs off the provider
route for live data.

## Context

ADR 0005 put the Anthropic adapter behind `ALLOW_EXTERNAL_MODEL` and refused `true` in every
deployed environment until a Phase 05 decision with security sign-off. Phase 05 runs the MVP
trial on platform dev, and the trial needs real drafts: a stub draft can't show whether the Brief
agent is a useful starting point.

The trial does not need live data. The owner writes every trial request for this project, so
platform dev can hold only synthetic data and still exercise the real model.

## Decision

1. **Dev holds only synthetic data.** Every request on platform dev is written by the owner for
   this project and contains no client, company or personal data. Nothing on dev is derived from a
   real request: no anonymised, redacted or edited copies. This replaces the phase file's
   "anonymised" wording, which the owner withdrew on 12 Dec 2026.

2. **A setting declares what data an environment may hold.** `DATA_CLASS` is `synthetic` (the
   default) or `live`. `platform-dev` is always `synthetic`; config refuses `live` there.
   `platform-prod` sets `live`.

3. **The external-model rule.** `ALLOW_EXTERNAL_MODEL=true` is allowed when either:
   - `PLATFORM_ENV` is `local` or `test`; or
   - `PLATFORM_ENV` is `platform-dev` and `DATA_CLASS` is `synthetic`.

   It is refused for `platform-prod` and for `DATA_CLASS=live`, whatever `NODE_ENV` is. This
   replaces ADR 0005's `NODE_ENV=production` refusal, because the dev container also runs with
   `NODE_ENV=production`. A test covers every combination of `PLATFORM_ENV`, `DATA_CLASS` and
   `NODE_ENV`.

4. **People confirm, and the platform records it.** Wherever `DATA_CLASS=synthetic` and the
   external model is on, the web app shows "Dev: synthetic data only. Drafts are sent to
   Anthropic." on every page. Creating a request needs the tick box "This request contains no
   client, company or personal data". The server enforces this too: it refuses a create request
   without `dataConfirmed: true`, and the `initiative.created` audit event records the data class
   and the confirmation.

5. **A missing key never stops the service.** If the key secret still holds the value
   CloudFormation generated (it doesn't have the shape of an Anthropic key), the service starts,
   routes every stage to the stub and logs one warning that names the secret but never its value.
   A key with the right shape that the API refuses fails the agent run, which pauses the drafting
   step, as before.

6. **Infra.** The dev task sets `DATA_CLASS=synthetic` and `ALLOW_EXTERNAL_MODEL=true`; the prod
   task sets `DATA_CLASS=live` and `ALLOW_EXTERNAL_MODEL=false`. CDK assertion tests check both.

`CODING_PRINCIPLES.md` section 11 is unchanged: only synthetic data goes into a model call until
security signs off the provider route.

## What security sign-off would change later

Allowing the external model where `DATA_CLASS=live` (platform prod) needs a new ADR with security
sign-off on:

- the provider route (Anthropic API or Amazon Bedrock) and its data-processing terms;
- which data may be sent, and redaction if any;
- the **database role split** from ADR 0004 (a migration-owner role and an application role that
  cannot disable the insert-only triggers). It is a prerequisite for prod and for any live data,
  not for dev, which never holds live data;
- the separation-of-duties mode for prod (ADR 0006).

Until then, the rule in `src/config` refuses it.

## Consequences

- The trial gets real Claude drafts on dev, at a small API cost the owner controls (credit with
  auto-reload off).
- The guarantee that no live data reaches the model rests on the data class, the owner's
  confirmation on every request, and config refusing the model wherever data may be live.
- Prod code keeps the model off; turning it on is a deliberate, reviewed change with a new ADR.
