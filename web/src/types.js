// @ts-check
// Shapes of the API answers the web app reads (see the README route table).

/**
 * @typedef {object} GateItem
 * @property {string} gateRunId Gate run.
 * @property {string} initiativeId Initiative.
 * @property {string} initiativeKey Readable key.
 * @property {string} title Initiative title.
 * @property {string} stageKey Stage.
 * @property {string} approverRole Role the gate needs.
 * @property {string | null} dueAt ISO timestamp.
 */

/**
 * @typedef {object} QuestionItem
 * @property {string} questionId Question.
 * @property {string} text The question.
 * @property {string} initiativeId Initiative.
 * @property {string} initiativeKey Readable key.
 * @property {string} title Initiative title.
 */

/**
 * @typedef {object} PausedStepItem
 * @property {string} stepRunId Step run.
 * @property {string} initiativeId Initiative.
 * @property {string} initiativeKey Readable key.
 * @property {string} title Initiative title.
 * @property {string} stageKey Stage.
 */

/**
 * @typedef {object} InboxView
 * @property {GateItem[]} gates Gates waiting for my roles.
 * @property {QuestionItem[]} questions Blocking questions on my Initiatives.
 * @property {PausedStepItem[]} pausedSteps Agent drafts that need a re-run.
 */

/**
 * @typedef {object} InitiativeSummary
 * @property {string} id Initiative.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string} status Status.
 * @property {string} currentStageKey Current stage.
 * @property {{ key: string } | null} currentStep Step under way.
 * @property {string} updatedAt ISO timestamp.
 */

/**
 * @typedef {object} InitiativeList
 * @property {InitiativeSummary[]} items This page.
 * @property {number} total How many in all.
 */

/**
 * @typedef {object} AgentRun
 * @property {string} status Its own status.
 * @property {string} model Model.
 * @property {number} tokensIn Input tokens.
 * @property {number} tokensOut Output tokens.
 * @property {number} costUsd Cost in US dollars.
 * @property {string | null} errorCode Why it failed.
 */

/**
 * @typedef {object} StageRunView
 * @property {string} id Stage run.
 * @property {string} stageKey Stage.
 * @property {number} attempt Attempt.
 * @property {string} state State.
 * @property {{ id: string, stepKey: string, stepType: string, cycle: number, state: string }[]} steps
 *   Steps of every cycle.
 * @property {{ id: string, packageId: string, approverRole: string, state: string }[]} gates Gates.
 * @property {{ id: string, type: string, title: string, isOutput: boolean, latestVersionId: string | null, latestNumber: number | null }[]} artifacts
 *   Artifacts with their latest version; `isOutput` marks the stage's own outputs.
 * @property {{ id: string, versionId: string, artifactId: string, text: string, blocking: boolean, status: string, answer: string | null }[]} questions
 *   Questions raised on its versions, most important first; `deferred` ones are left for
 *   Requirements analysis.
 * @property {Record<string, boolean>} allowed What the permission matrix lets the reader do here.
 * @property {{ id: string, packageHash: string, status: string, versionIds: string[] }[]} packages
 *   Review packages.
 * @property {{ status: string, latestRun: AgentRun | null } | null} agent The stage agent's status.
 */

/**
 * @typedef {object} InitiativeView
 * @property {string} id Initiative.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string} status Status.
 * @property {string} currentStageKey Current stage.
 * @property {string} requesterId Who raised it.
 * @property {StageRunView[]} stageRuns Stage runs, oldest first.
 */

/**
 * @typedef {object} VersionSummary
 * @property {string} id Version.
 * @property {string} artifactId Artifact.
 * @property {number} number Number within the artifact.
 * @property {string} contentHash SHA-256 of the content.
 * @property {string} format `markdown`, `text` or `json`.
 * @property {'user' | 'agent'} createdByType Person or agent.
 * @property {string} createdById Author ID.
 * @property {string | null} createdByName Author's name, when known.
 * @property {string} createdAt ISO timestamp.
 */

/** @typedef {VersionSummary & { content: string }} Version */

/**
 * @typedef {object} VersionHistory
 * @property {string} artifactId Artifact.
 * @property {string} type Artifact type.
 * @property {string} title Artifact title.
 * @property {string} initiativeId Its Initiative.
 * @property {boolean} canEdit Whether the reader may save a new version now.
 * @property {boolean} reopensReview Whether saving reopens review of an approved stage.
 * @property {VersionSummary[]} versions Oldest first.
 */

/**
 * @typedef {object} VersionDiff
 * @property {{ id: string, number: number }} from Compared from.
 * @property {{ id: string, number: number }} to Compared to.
 * @property {{ change: 'same' | 'added' | 'removed', text: string }[]} parts Line diff.
 */

export {};

/**
 * @typedef {object} PlatformInfo
 * @property {'synthetic' | 'live'} dataClass What data the environment may hold.
 * @property {boolean} externalModel Whether drafts go to an external model.
 * @property {boolean} dataConfirmationRequired Whether a new request needs the data confirmation.
 */

/**
 * @typedef {object} TimelineEvent
 * @property {string} seq Position in the audit chain.
 * @property {string} id Event ID.
 * @property {string} occurredAt ISO timestamp.
 * @property {'user' | 'agent' | 'system'} actorType Who acted.
 * @property {string} actorId Their ID.
 * @property {string | null} actorName A signed-in person's display name.
 * @property {string} action What happened, e.g. `decision.recorded`.
 * @property {string} entityType Kind of record.
 * @property {string} entityId Its ID.
 * @property {Record<string, unknown>} data Details.
 * @property {string} prevHash Previous event's hash.
 * @property {string} hash This event's hash.
 */

/**
 * @typedef {object} TimelinePage
 * @property {TimelineEvent[]} events Newest first.
 * @property {string | null} nextBefore Cursor for the next (older) page.
 */

/**
 * @typedef {{ ok: true, checked: number } | { ok: false, checked: number, firstBreak: { seq: string, id: string | null, reason: string } }} ChainVerification
 */

/**
 * @typedef {object} AgentRunDetails
 * @property {string} id Agent run.
 * @property {string} stageKey Stage.
 * @property {number} attempt Attempt.
 * @property {string} status Status.
 * @property {string} provider Provider.
 * @property {string} model Model.
 * @property {string} templateVersion Template version.
 * @property {number | null} tokensIn Input tokens.
 * @property {number | null} tokensOut Output tokens.
 * @property {number | null} costUsd Cost in US dollars.
 * @property {number | null} durationMs Duration.
 * @property {string | null} errorCode Why it failed.
 * @property {string} createdAt ISO timestamp.
 * @property {{ rating: string, comment: string | null } | null} myRating The caller's rating.
 */

/**
 * @typedef {object} TrialInitiative
 * @property {string} id Initiative.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string | null} rating Most recent rating of its drafts.
 * @property {number} ratings How many ratings.
 * @property {number} humanEdits Versions people saved before approval.
 * @property {number} changeRounds Rounds of requested changes.
 * @property {number | null} msToApproval Request to first approval.
 * @property {number} tokens Tokens.
 * @property {number} costUsd Cost in US dollars.
 */

/**
 * @typedef {object} TrialSummary
 * @property {TrialInitiative[]} initiatives Per Initiative.
 * @property {{ initiatives: number, rated: number, useful: number }} totals Counts.
 */
