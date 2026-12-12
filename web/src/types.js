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
 * @typedef {object} StageRunView
 * @property {string} id Stage run.
 * @property {string} stageKey Stage.
 * @property {number} attempt Attempt.
 * @property {string} state State.
 */

/**
 * @typedef {object} InitiativeView
 * @property {string} id Initiative.
 * @property {string} key Readable key.
 * @property {string} title Title.
 * @property {string} status Status.
 * @property {string} currentStageKey Current stage.
 * @property {StageRunView[]} stageRuns Stage runs, oldest first.
 */

export {};
