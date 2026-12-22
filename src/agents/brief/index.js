// @ts-check
// The Brief agent: one structured model call drafts the Brief, which is rendered into the four
// Brief outputs and checked against the template's rubric.
import { AgentRunError } from '../../errors/index.js';
import { buildBriefMessages } from './prompt.js';
import { applyQuestionRules } from './questions.js';
import { renderBrief } from './render.js';
import { checkBrief } from './rubric.js';

/** @import { CompletionResult, DraftResult, StageAgent } from '../../ai/index.js' */
/** @import { BriefOutput } from './schema.js' */
/** @import { BriefTemplate } from './template.js' */

export { BRIEF_CHECK_IDS, checkBrief } from './rubric.js';
export { buildBriefMessages, escapeData } from './prompt.js';
export { applyQuestionRules, MAX_NON_BLOCKING_QUESTIONS } from './questions.js';
export { renderBrief } from './render.js';
export {
  BRIEF_OUTPUT_SCHEMAS,
  briefJsonSchema,
  briefOutputSchemaV1,
  briefOutputSchemaV2,
  briefOutputSchemaV3,
  NFR_CATEGORIES,
} from './schema.js';
export { loadOrganisationContext } from './context.js';
export { BRIEF_TEMPLATE_VERSION, loadBriefTemplate } from './template.js';

/** The agent key Brief's stage configuration names. */
export const BRIEF_AGENT_KEY = 'product-brief-agent';
/** Agent version, recorded on every run. Bump it when the agent's code changes its output. */
export const BRIEF_AGENT_VERSION = '1.1.0';
/** Output budget for one Brief, thinking included. Below the API's limit for a non-streamed call. */
export const BRIEF_MAX_TOKENS = 16_000;

/**
 * The Brief in a model result, checked against the template's schema.
 * @param {CompletionResult} result Model result.
 * @param {Readonly<BriefTemplate>} template Template the Brief was drafted with.
 * @returns {BriefOutput} The Brief.
 * @throws {AgentRunError} When the result holds no Brief of the right shape (worth one retry).
 */
function parseBrief(result, template) {
  const block = result.content.find((each) => each.type === 'json');
  const parsed = template.parser.safeParse(block?.value);
  if (!parsed.success) {
    throw new AgentRunError('The model did not return a Brief of the required shape', {
      reason: 'invalid_draft',
      retryable: true,
    });
  }
  return parsed.data;
}

/**
 * Create the Brief agent.
 * @param {Readonly<BriefTemplate>} template Loaded template.
 * @param {import('./context.js').OrganisationContext} [organisation] Where the organisation is and
 *   which regulations apply, passed to the model as data (from `config/context.yaml`).
 * @returns {StageAgent} The agent.
 */
export function createBriefAgent(template, organisation) {
  /** Parsed Briefs by draft, for the self-check. */
  /** @type {WeakMap<DraftResult, BriefOutput>} */
  const briefs = new WeakMap();
  return {
    key: BRIEF_AGENT_KEY,
    version: BRIEF_AGENT_VERSION,
    templateVersion: template.version,
    async draft(context) {
      const result = await context.callModel({
        system: template.system,
        messages: buildBriefMessages(context, organisation),
        outputSchema: template.outputSchema,
        maxTokens: BRIEF_MAX_TOKENS,
      });
      const brief = applyQuestionRules(parseBrief(result, template), context.unansweredQuestions);
      const deferred = 'forRequirementsAnalysis' in brief ? brief.forRequirementsAnalysis : [];
      /** @type {DraftResult} */
      const draft = {
        artifacts: renderBrief(brief),
        openQuestions: [
          ...brief.openQuestions
            .filter((question) => question.text.trim().length > 0)
            .map((question) => ({ text: question.text.trim(), blocking: question.blocking })),
          ...deferred.map((text) => ({ text, blocking: false, deferred: true })),
        ],
        replacesQuestions: 'forRequirementsAnalysis' in brief,
        usage: result.usage,
      };
      briefs.set(draft, brief);
      return draft;
    },
    async selfCheck(draft) {
      const brief = briefs.get(draft);
      if (brief === undefined) {
        throw new Error('selfCheck was given a draft this agent did not make');
      }
      return checkBrief(brief, template.rubric);
    },
  };
}
