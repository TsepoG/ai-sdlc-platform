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

/** What the v1 Brief agent returns: the Brief's sections, its assumptions and its open questions. */
export const briefOutputSchemaV1 = z.strictObject({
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

/**
 * What the v2 Brief agent returns: v1 plus a testable hypothesis statement, and business rules
 * kept apart from the NFRs.
 */
export const briefOutputSchema = z.strictObject({
  featureHypothesis: z.strictObject({
    statement: z
      .string()
      .describe(
        'One testable sentence: "We believe [change] for [users] will [outcome], measured by [measure]."',
      ),
    ...briefOutputSchemaV1.shape.featureHypothesis.shape,
  }),
  userJourneys: briefOutputSchemaV1.shape.userJourneys,
  businessRules: z
    .array(z.strictObject({ rule: z.string(), source }))
    .describe(
      'Rules the feature must enforce, such as "a link expires after 7 days". Not NFRs: NFRs are quality attributes.',
    ),
  nfrs: briefOutputSchemaV1.shape.nfrs,
  epics: briefOutputSchemaV1.shape.epics,
  assumptions: briefOutputSchemaV1.shape.assumptions,
  openQuestions: briefOutputSchemaV1.shape.openQuestions,
});

/** @typedef {z.infer<typeof briefOutputSchemaV1>} BriefOutputV1 */
/** @typedef {z.infer<typeof briefOutputSchema>} BriefOutputV2 */
/** @typedef {BriefOutputV1 | BriefOutputV2} BriefOutput A Brief of either template version. */

/** The output schema of each Brief template version. */
export const BRIEF_OUTPUT_SCHEMAS = Object.freeze({
  'brief/v1': briefOutputSchemaV1,
  'brief/v2': briefOutputSchema,
});

/** @typedef {keyof typeof BRIEF_OUTPUT_SCHEMAS} BriefTemplateVersion */

/**
 * The JSON Schema sent to the model, derived from the Zod schema. The template's
 * `output.schema.json` must equal it (tested), so the file a reviewer reads is what is sent.
 * @param {BriefTemplateVersion} [version] Template version (default v2).
 * @returns {Record<string, unknown>} JSON Schema without the `$schema` key.
 */
export function briefJsonSchema(version = 'brief/v2') {
  const schema = /** @type {Record<string, unknown>} */ (
    z.toJSONSchema(BRIEF_OUTPUT_SCHEMAS[version])
  );
  delete schema.$schema;
  return schema;
}
