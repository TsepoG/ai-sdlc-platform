// @ts-check
// Load a versioned Brief template folder: system prompt, output schema and rubric.
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { ConfigError } from '../../errors/index.js';
import { BRIEF_CHECK_IDS } from './rubric.js';
import { BRIEF_OUTPUT_SCHEMAS, briefJsonSchema } from './schema.js';

/** @import { RubricItem } from './rubric.js' */

/** Template version the Brief agent drafts with unless routing names another: `brief/<folder>`. */
export const BRIEF_TEMPLATE_VERSION = 'brief/v3';

/** @typedef {import('./schema.js').BriefTemplateVersion} BriefTemplateVersion */

const rubricSchema = z.strictObject({
  checks: z
    .array(
      z.strictObject({
        id: z.enum(/** @type {[string, ...string[]]} */ ([...BRIEF_CHECK_IDS])),
        description: z.string().min(1),
      }),
    )
    .min(1),
});

/**
 * @typedef {object} BriefTemplate
 * @property {BriefTemplateVersion} version Template version, e.g. `brief/v3`.
 * @property {string} system System prompt.
 * @property {Record<string, unknown>} outputSchema JSON Schema of the output.
 * @property {import('zod').ZodType<import('./schema.js').BriefOutput>} parser The same schema, to
 *   check what the model returns.
 * @property {ReadonlyArray<RubricItem>} rubric Self-check items.
 */

/**
 * Load and check a Brief template from `<templatesDir>/<version>`. The output schema file must
 * match the schema the agent validates with, so the two can never drift apart.
 * @param {string} templatesDir Templates directory, e.g. `config/templates`.
 * @param {string} [version] Template version (default `BRIEF_TEMPLATE_VERSION`).
 * @returns {Promise<Readonly<BriefTemplate>>} The template.
 * @throws {ConfigError} When the version is unknown, or a file is missing or invalid.
 */
export async function loadBriefTemplate(templatesDir, version = BRIEF_TEMPLATE_VERSION) {
  if (!Object.hasOwn(BRIEF_OUTPUT_SCHEMAS, version)) {
    throw new ConfigError(
      `Unknown Brief template ${version}; expected one of: ${Object.keys(BRIEF_OUTPUT_SCHEMAS).join(', ')}`,
    );
  }
  const known = /** @type {BriefTemplateVersion} */ (version);
  const dir = join(templatesDir, known);
  /** @type {(name: string) => Promise<string>} */
  const read = async (name) => {
    try {
      return await readFile(join(dir, name), 'utf8');
    } catch (error) {
      throw new ConfigError(`Brief template file ${name} cannot be read from ${dir}`, {
        cause: error,
      });
    }
  };
  const system = (await read('system.md')).trim();
  if (system.length === 0) {
    throw new ConfigError('Brief template system.md is empty');
  }
  const outputSchema = parseJson(await read('output.schema.json'));
  if (!isDeepStrictEqual(outputSchema, briefJsonSchema(known))) {
    throw new ConfigError(
      'Brief template output.schema.json does not match the agent schema; regenerate it',
    );
  }
  const rubric = rubricSchema.safeParse(parseYaml(await read('rubric.yaml')));
  if (!rubric.success) {
    throw new ConfigError(
      `Brief template rubric.yaml is invalid: ${z.prettifyError(rubric.error)}`,
    );
  }
  return Object.freeze({
    version: known,
    system,
    outputSchema,
    parser: BRIEF_OUTPUT_SCHEMAS[known],
    rubric: Object.freeze(rubric.data.checks.map((item) => Object.freeze(item))),
  });
}

/**
 * @param {string} text JSON text.
 * @returns {Record<string, unknown>} Parsed object.
 * @throws {ConfigError} When it is not JSON.
 */
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ConfigError('Brief template output.schema.json is not valid JSON', { cause: error });
  }
}

/**
 * @param {string} text YAML text.
 * @returns {unknown} Parsed document.
 * @throws {ConfigError} When it is not YAML.
 */
function parseYaml(text) {
  try {
    return parse(text);
  } catch (error) {
    throw new ConfigError('Brief template rubric.yaml is not valid YAML', { cause: error });
  }
}
