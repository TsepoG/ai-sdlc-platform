# 0010. Requirements analysis is its own stage

**Status:** Accepted (2026-12-21), owner's decision.

## Context

The workflow had seven stages. The Brief drafts a feature hypothesis, user journeys, high-level
NFRs and epics, and UX design and Tech design started straight from those. Nothing in between
turned the Brief into detailed, testable requirements. So each later stage would have had to
work out scope, business rules, data and integration needs on its own, and Work breakdown had
nothing to trace its stories back to.

Folding requirements into the Brief would make the Brief agent and its review much larger, and
the people who approve the epics are not always the ones who can judge detailed requirements.

## Decision

1. **Requirements analysis is a stage of its own, between Brief and UX design.** The flow is
   eight stages: brief → requirements-analysis → ux-design → tech-design → work-breakdown →
   build → deploy → test. Its file is `config/stages/02-requirements-analysis.yaml`, and the
   later stage files are renumbered `03` to `08`.

2. **What it takes and drafts.** It takes the approved Brief's feature hypothesis, user journeys,
   NFRs and epics. Its agent (`requirements-analysis-agent`) drafts scope and assumptions,
   stakeholders and roles, business rules, functional requirements, non-functional requirements,
   data requirements, integrations and dependencies, a traceability matrix and a decisions log.

3. **Steps.** `draft` (work, agent drafts, contributor), then the gate `requirements-approval`
   (48-hour SLA). The approver is the **product owner for now**; the real approving role is
   decided at the stage's slice. It can send work back to the Brief.

4. **How later stages use it.**
   - UX design and Tech design take the functional and non-functional requirements.
   - Tech design no longer takes the Brief's `nfrs`: the detailed non-functional requirements
     refine and replace them, and two sources for the same thing could disagree. UX design keeps
     the Brief's epics and user journeys, which the requirements do not replace.
   - Work breakdown takes the functional requirements and the traceability matrix, so every
     story can trace back to a requirement.
   - UX design, Tech design and Work breakdown can send work back to Requirements analysis, for
     a requirement that is missing, contradictory, infeasible or not testable. Build, Deploy and
     Test can't: their rework is about code and releases, and goes through Work breakdown.

5. **Configured, not enabled.** The stage is `enabled: false` and routed to the stub provider.
   This change adds no agent, template, Jira or Confluence work.

## Consequences

- An Initiative whose Brief is approved now waits for `requirements-analysis`, not `ux-design`.
  Both are disabled, so the MVP behaves the same: the Initiative waits at the next stage.
- Everything that counted seven stages counts eight: `/stages`, the CI image check and the
  platform deploy smoke test.
- The stage slices become Brief (full) → Requirements analysis → UX design → …, with all stages
  live around mid-August 2027 (`docs/phases/ROADMAP.md`).
- Initiatives created before this change keep the stage runs they have; none has gone past the
  Brief, because every later stage was disabled.

## Notes for the stage's slice

These are decided in principle and are built at the slice, not now:

- **Questions from the Brief:** the questions the Brief deferred ("For requirements analysis" on
  the Initiative page, status `deferred`) are input to this stage, along with any non-blocking
  ones left unanswered when the Brief was approved. The deferred list is also a section of the
  approved feature hypothesis.
- **Jira:** the agent drafts the requirements as Jira issues under the Brief's epics. Writes
  happen only from the approved version, through the outbox, like every other downstream write.
- **Confluence:** the requirements are documented in **one Confluence space** as a structured
  page tree (for example one branch per Initiative, with a page per output), not scattered
  across team spaces.
- **Edits in Jira or Confluence:** people may edit the issues and pages there after approval;
  the platform **allows the edit and flags it** (it shows that the system of record differs from
  the approved version) rather than blocking or silently overwriting it.
- **Approver:** replace the interim product-owner gate with the role chosen at the slice.
