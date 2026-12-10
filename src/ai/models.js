// @ts-check
import { parse } from 'yaml';
import { z } from 'zod';
import { RoutingError } from '../errors/index.js';

const modelSchema = z.strictObject({
  inputUsdPerMTok: z.number().nonnegative().finite(),
  outputUsdPerMTok: z.number().nonnegative().finite(),
  maxContextTokens: z.number().int().positive(),
});

const catalogueSchema = z.record(z.string().min(1), z.record(z.string().min(1), modelSchema));

/**
 * @typedef {object} ModelInfo
 * @property {number} inputUsdPerMTok List price per million input tokens, in US dollars.
 * @property {number} outputUsdPerMTok List price per million output tokens, in US dollars.
 * @property {number} maxContextTokens Largest context the model accepts.
 */

/**
 * @typedef {Readonly<Record<string, Readonly<Record<string, Readonly<ModelInfo>>>>>} ModelCatalogue
 *   Models by provider ID, then model ID.
 */

/**
 * Parse and validate `config/models.yaml`: prices and context sizes per provider and model. Prices
 * are configuration so a run's cost is computed, never hard-coded.
 * @param {string} text YAML text.
 * @returns {ModelCatalogue} Validated, frozen catalogue.
 * @throws {RoutingError} When the YAML is malformed or a model entry is invalid.
 */
export function parseModels(text) {
  /** @type {unknown} */
  let document;
  try {
    document = parse(text);
  } catch (error) {
    throw new RoutingError('Model catalogue is not valid YAML', { cause: error });
  }
  const result = catalogueSchema.safeParse(document);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new RoutingError(`Invalid model catalogue: ${problems}`, { cause: result.error });
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(result.data).map(([provider, models]) => [
        provider,
        Object.freeze(
          Object.fromEntries(Object.entries(models).map(([id, info]) => [id, Object.freeze(info)])),
        ),
      ]),
    ),
  );
}

/**
 * Look up a model's prices and context size.
 * @param {ModelCatalogue} catalogue Model catalogue.
 * @param {string} provider Provider ID.
 * @param {string} model Model ID.
 * @returns {Readonly<ModelInfo> | undefined} The entry, or undefined when the model is not listed.
 */
export function findModel(catalogue, provider, model) {
  const models = Object.hasOwn(catalogue, provider) ? catalogue[provider] : undefined;
  return models !== undefined && Object.hasOwn(models, model) ? models[model] : undefined;
}
