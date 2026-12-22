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
export const briefOutputSchemaV2 = z.strictObject({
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

/**
 * What the v3 Brief agent returns: v2, with questions kept to what the Brief itself needs, a list
 * of detail left for requirements analysis, and whether the Brief is ready.
 */
export const briefOutputSchemaV3 = z.strictObject({
  ...briefOutputSchemaV2.shape,
  openQuestions: z
    .array(
      z.strictObject({
        text: z.string(),
        blocking: z
          .boolean()
          .describe('True only if the Brief cannot be approved until it is answered.'),
      }),
    )
    .describe(
      'Only questions whose answer would change the problem, scope, users, success measures or a key business rule. Every blocking question, then at most 5 others, most important first.',
    ),
  forRequirementsAnalysis: z
    .array(z.string())
    .describe(
      'More detailed questions, one per item, most important first. They need no answer before the Brief is approved.',
    ),
  readiness: z.strictObject({
    ready: z.boolean().describe('True only when no open question is blocking.'),
    blockingCount: z.number().describe('How many open questions are blocking.'),
    summary: z.string().describe('One sentence on why the Brief is or is not ready.'),
  }),
});

/** @typedef {z.infer<typeof briefOutputSchemaV1>} BriefOutputV1 */
/** @typedef {z.infer<typeof briefOutputSchemaV2>} BriefOutputV2 */
/** @typedef {z.infer<typeof briefOutputSchemaV3>} BriefOutputV3 */
/** @typedef {BriefOutputV1 | BriefOutputV2 | BriefOutputV3} BriefOutput A Brief of any template version. */

/** The output schema of each Brief template version. */
export const BRIEF_OUTPUT_SCHEMAS = Object.freeze({
  'brief/v1': briefOutputSchemaV1,
  'brief/v2': briefOutputSchemaV2,
  'brief/v3': briefOutputSchemaV3,
});

/** @typedef {keyof typeof BRIEF_OUTPUT_SCHEMAS} BriefTemplateVersion */

/**
 * The JSON Schema sent to the model, derived from the Zod schema. The template's
 * `output.schema.json` must equal it (tested), so the file a reviewer reads is what is sent.
 * @param {BriefTemplateVersion} [version] Template version (default v3).
 * @returns {Record<string, unknown>} JSON Schema without the `$schema` key.
 */
export function briefJsonSchema(version = 'brief/v3') {
  const schema = /** @type {Record<string, unknown>} */ (
    z.toJSONSchema(BRIEF_OUTPUT_SCHEMAS[version])
  );
  delete schema.$schema;
  return schema;
}
