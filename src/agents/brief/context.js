// @ts-check
// Organisation context for the Brief agent (`config/context.yaml`): where the organisation works
// and which regulations apply, so NFRs name the real regime. Passed to the model as data.
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import { ConfigError } from '../../errors/index.js';

const SHORT = 200;

const contextSchema = z.strictObject({
  organisation: z.strictObject({
    region: z.string().min(1).max(SHORT),
    regulations: z.array(z.string().min(1).max(SHORT)).max(20),
  }),
});

/**
 * @typedef {object} OrganisationContext
 * @property {string} region Where the organisation works, e.g. South Africa.
 * @property {ReadonlyArray<string>} regulations Regulations that apply, e.g. POPIA.
 */

/**
 * Load and check the organisation context file.
 * @param {string} file Path, e.g. `config/context.yaml`.
 * @returns {Promise<Readonly<OrganisationContext>>} The context.
 * @throws {ConfigError} When the file is missing or invalid.
 */
export async function loadOrganisationContext(file) {
  /** @type {unknown} */
  let document;
  try {
    document = parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new ConfigError(`Organisation context ${file} cannot be read`, { cause: error });
  }
  const result = contextSchema.safeParse(document);
  if (!result.success) {
    throw new ConfigError(
      `Organisation context ${file} is invalid: ${z.prettifyError(result.error)}`,
    );
  }
  return Object.freeze({
    region: result.data.organisation.region,
    regulations: Object.freeze([...result.data.organisation.regulations]),
  });
}
