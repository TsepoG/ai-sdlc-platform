# 0006. Separation of duties is a setting, off for now

**Status:** Accepted (2026-12-10), owner's decision. Revisit before real data is used (Phase 05) or when the configurable rule is built.

## Context

Until now the platform enforced separation of duties on every gate: anyone who created or edited a version in a review package, or who submitted it, could not decide its gates. Phase 03 already narrowed "author" so that supplying a source version (such as the original request) doesn't count.

In the MVP trial the same person will often create a request, submit the agent's draft and be the product owner who approves it. Under the rule above they couldn't approve, and the trial has too few people to always find a second one. The owner wants the rule available but not enforced yet, with a configurable rule built later.

## Decision

1. **A setting, `SEPARATION_OF_DUTIES`, read in `src/config`:**

   | Value                    | Who may not decide a gate (besides anyone without its role)              |
   | ------------------------ | ------------------------------------------------------------------------ |
   | `off` (default)          | Nobody: anyone with the gate's approver role may decide                  |
   | `editors`                | Anyone who created or edited a version of a packaged artifact            |
   | `editors-and-submitters` | Those, and whoever submitted the package (the behaviour before this ADR) |

   Supplying a source version never counts as editing, in any mode.

2. **The role check always applies.** Someone without the gate's approver role is refused (403) whatever the setting. Agents still never decide.

3. **The rule stays in code.** `barredDeciders` in `src/workflow` (pure) turns the mode into the people barred, and `decide` passes them to `assertCanDecide`. With `off` that list is empty, so only the role check refuses. Every mode is tested.

4. **Self-approvals stay visible.** The `decision.recorded` audit event records the mode in force and whether the decider edited (`deciderEdited`) or submitted (`deciderSubmitted`) the package, in every mode. An auditor can list self-approvals from the hash-chained audit trail.

## Consequences

- One person can take an Initiative's Brief from request to approval. That is the trial's intent, and the audit trail shows when it happens.
- The default is the least strict mode. Before real data or production use, the owner should decide the mode per environment, or replace this setting with the configurable rule (for example per stage or per gate).
- This supersedes the separation-of-duties rule in `CODING_PRINCIPLES.md` §10 and `docs/design/core-design.md` §9, which now point here.
