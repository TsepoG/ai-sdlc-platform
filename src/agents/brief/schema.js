// @ts-check
// The Brief agent's structured output. Only what the model API's structured outputs accept is
// used (types, enums, required fields, no extra keys): content rules such as "at least one epic"
// are rubric checks, so a weak draft becomes open questions for a reviewer instead of a failed run.
import { z } from 'zod';

/** NFR categories, from core-design. */
export const NFR_CATEGORIES = /** @type {const} */ ([
  'performance',
  'security',
  'availability',
  'scalability',
  'usability',
  'compliance',
  'observability',
  'other',
]);

const source = z
  .enum(['stated', 'assumed'])
  .describe('"stated" if the inputs say this; "assumed" if you inferred it.');

/** What the Brief agent returns: the Brief's sections, its assumptions and its open questions. */
export const briefOutputSchema = z.strictObject({
  featureHypothesis: z.strictObject({
    problem: z.string().describe('The problem the feature solves, for whom.'),
    users: z.array(z.string()).describe('Who has the problem.'),
    proposedSolution: z.string().describe('What the feature does, in outline.'),
    successMeasures: z
      .array(z.string())
      .describe('How we will know it worked: observable, ideally measurable.'),
  }),
  userJourneys: z.array(
    z.strictObject({
      title: z.string(),
      actor: z.string().describe('Who goes through the journey.'),
      steps: z.array(z.string()),
      source,
    }),
  ),
  nfrs: z.array(
    z.strictObject({
      category: z.enum(NFR_CATEGORIES),
      requirement: z.string(),
      source,
    }),
  ),
  epics: z.array(
    z.strictObject({
      title: z.string(),
      description: z.string(),
      why: z.string().describe('The user or business value of the epic.'),
      source,
    }),
  ),
  assumptions: z
    .array(z.string())
    .describe('Everything you assumed that the inputs do not say, one per item.'),
  openQuestions: z.array(
    z.strictObject({
      text: z.string(),
      blocking: z
        .boolean()
        .describe('True only if the Brief cannot be approved until it is answered.'),
    }),
  ),
});

/** @typedef {z.infer<typeof briefOutputSchema>} BriefOutput */

/**
 * The JSON Schema sent to the model, derived from the Zod schema. The template's
 * `output.schema.json` must equal it (tested), so the file a reviewer reads is what is sent.
 * @returns {Record<string, unknown>} JSON Schema without the `$schema` key.
 */
export function briefJsonSchema() {
  const schema = /** @type {Record<string, unknown>} */ (z.toJSONSchema(briefOutputSchema));
  delete schema.$schema;
  return schema;
}
