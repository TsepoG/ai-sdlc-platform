# 0005. Anthropic API adapter first, behind an external-model switch

**Status:** Accepted (2026-12-10) for Phase 03. The provider route for real data stays open (see below). The deployed refusal is replaced by ADR 0009 (real model on platform dev, synthetic data only).

## Context

Phase 03 adds the first stage agent (Brief) and needs a real model to try it. Two open questions bear on this:

- **Route:** call the Anthropic API directly, or Claude through Amazon Bedrock. Security has not chosen.
- **Data:** no real company data may reach a model provider until security signs off the route.

The AI layer is vendor-neutral by design (core-design section 7): stages talk to `ModelProvider` and `StageAgent` contracts, and vendor SDKs are imported only under `src/ai-adapters/<vendor>/` (lint-enforced). So the first adapter can be built now without settling the route, as long as nothing sends data to it in a deployed environment.

## Decision

1. **The first adapter is the Anthropic API** (`src/ai-adapters/anthropic/`, `@anthropic-ai/sdk`). It is the shortest path to a working agent and the owner can get a key directly. A Bedrock adapter, if chosen later, is another provider behind the same contract, and swapping is a routing change (`config/routing.yaml`).

2. **An external-model switch, off by default.** `ALLOW_EXTERNAL_MODEL` (default `false`) must be `true` before any provider other than the offline stub is used. It is enforced three times:
   - **config** refuses `true` unless `PLATFORM_ENV` is `local` or `test` and `NODE_ENV` isn't `production`, and requires `ANTHROPIC_API_KEY` when it is `true`;
   - **routing** resolves every stage to the stub fallback while it is `false`, and the Anthropic provider is not even registered;
   - **the agent runtime's data guard** refuses a non-stub provider while it is `false`, before any input is read.

   The deployed task sets it to `false` explicitly, and a CDK test asserts that for dev and prod.

3. **The key lives in its own long-lived stack.** `ai-sdlc-platform-secrets-<env>` holds the Secrets Manager secret `ai-sdlc-platform/<env>/anthropic-api-key`, retained on deletion, separate from the platform stack. Destroying the platform stack to pause dev keeps the key. ECS injects it as `ANTHROPIC_API_KEY` through the execution role; nothing logs it. It is unused while the switch is off.

4. **Costs and retries are bounded.** Model IDs and prices come from config (`config/models.yaml`); an unpriced model is refused before any call. The SDK retries a call at most twice (`MODEL_MAX_RETRIES`), and an agent-run job gets two attempts, so a failing run makes at most six calls before its drafting step pauses.

5. **Structured output, not a forced tool.** The Brief agent asks for JSON through the API's native structured outputs (`output_config.format`). Current models reject a forced `tool_choice`, and the structured-output schema can't express length or count limits, so those are deterministic rubric checks that raise open questions instead.

## Phase 05 decision: lifting the deployed refusal

Allowing `ALLOW_EXTERNAL_MODEL=true` in `platform-dev` or `platform-prod` is **not** decided here. It is a Phase 05 decision and needs **security sign-off** on:

- the provider route (Anthropic API or Bedrock) and its data-processing terms;
- which data may be sent, and redaction if any;
- the ALB being behind SSO or internal (it is public HTTP today);
- the database role split from ADR 0004.

Until then, the refusal in `src/config` stays, and the only real model calls are the owner's: the tagged live test and local runs with synthetic data.

## Consequences

- The platform runs end to end offline: with the switch off, the stub returns a placeholder Brief that fits the schema, so CI and dev exercise the whole flow without a key.
- Trying the real agent needs a local run with the owner's key and synthetic inputs (README).
- Adding Bedrock later means a new adapter folder and a routing change, not workflow changes.
- The old placeholder secret `ai-sdlc-platform/<env>/model-api-key` in the platform stack is removed. It only ever held a placeholder.
