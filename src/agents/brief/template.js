// @ts-check
// Load a versioned Brief template folder: system prompt, output schema and rubric.
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { ConfigError } from '../../errors/index.js';
import { BRIEF_CHECK_IDS } from './rubric.js';
import { briefJsonSchema } from './schema.js';

/** @import { RubricItem } from './rubric.js' */

/** Template version the Brief agent drafts with: `brief/<folder>`. */
export const BRIEF_TEMPLATE_VERSION = 'brief/v1';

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
 * @property {string} version Template version, e.g. `brief/v1`.
 * @property {string} system System prompt.
 * @property {Record<string, unknown>} outputSchema JSON Schema of the output.
 * @property {ReadonlyArray<RubricItem>} rubric Self-check items.
 */

/**
 * Load and check the Brief template from `<templatesDir>/brief/v1`. The output schema file must
 * match the schema the agent validates with, so the two can never drift apart.
 * @param {string} templatesDir Templates directory, e.g. `config/templates`.
 * @returns {Promise<Readonly<BriefTemplate>>} The template.
 * @throws {ConfigError} When a file is missing or invalid.
 */
export async function loadBriefTemplate(templatesDir) {
  const dir = join(templatesDir, BRIEF_TEMPLATE_VERSION);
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
  if (!isDeepStrictEqual(outputSchema, briefJsonSchema())) {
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
    version: BRIEF_TEMPLATE_VERSION,
    system,
    outputSchema,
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
