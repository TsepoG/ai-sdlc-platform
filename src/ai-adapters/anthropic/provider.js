// @ts-check
import Anthropic from '@anthropic-ai/sdk';
import { findModel } from '../../ai/index.js';
import { ConfigError, ProviderError } from '../../errors/index.js';
import { throwProviderError } from './errors.js';
import { toAnthropicRequest } from './map-request.js';
import { toCompletionResult } from './map-result.js';

/** @import { ModelCatalogue, ModelProvider, ModelInfo } from '../../ai/index.js' */
/** @import { AnthropicClient } from './types.js' */

/** Provider ID used in config/routing.yaml and config/models.yaml. */
export const ANTHROPIC_PROVIDER_ID = 'anthropic';

/**
 * @typedef {object} AnthropicProviderOptions
 * @property {ModelCatalogue} models Model catalogue; only models listed under `anthropic` are called.
 * @property {string} [apiKey] API key, from src/config; required unless `client` is given.
 * @property {number} [timeoutMs] Per-request timeout; required unless `client` is given.
 * @property {number} [maxRetries] SDK retries for retryable errors; required unless `client` is given.
 * @property {AnthropicClient} [client] Client to use instead of the SDK (tests inject a fake).
 * @property {import('@anthropic-ai/sdk').ClientOptions['fetch']} [fetch] HTTP function for the SDK
 *   client (tests inject one that answers locally, so the SDK's own error handling runs offline).
 */

/**
 * Create the SDK client. The key is always passed explicitly so the SDK never falls back to
 * credentials it might find elsewhere in the environment.
 * @param {AnthropicProviderOptions} options Options.
 * @returns {AnthropicClient} SDK client.
 * @throws {ConfigError} When the key, timeout or retries are missing.
 */
function createClient({ apiKey, timeoutMs, maxRetries, fetch }) {
  if (apiKey === undefined || timeoutMs === undefined || maxRetries === undefined) {
    throw new ConfigError('The Anthropic provider needs an API key, a timeout and a retry count');
  }
  return new Anthropic({ apiKey, timeout: timeoutMs, maxRetries, fetch });
}

/**
 * Create the Anthropic ModelProvider. This folder is the only place the vendor SDK is imported.
 * @param {AnthropicProviderOptions} options Model catalogue, credentials and client settings.
 * @returns {ModelProvider} The provider.
 * @throws {ConfigError} When no client is given and the SDK settings are incomplete.
 */
export function createAnthropicProvider(options) {
  const client = options.client ?? createClient(options);

  /**
   * Prices and context size for a model, refusing models the catalogue does not list, so cost
   * is never silently zero.
   * @param {string} model Model ID.
   * @returns {Readonly<ModelInfo>} Catalogue entry.
   * @throws {ProviderError} When the model is not in the catalogue.
   */
  function modelInfo(model) {
    const info = findModel(options.models, ANTHROPIC_PROVIDER_ID, model);
    if (info === undefined) {
      throw new ProviderError(`Model "${model}" has no entry in the model catalogue`, {
        reason: 'model_not_configured',
        retryable: false,
      });
    }
    return info;
  }

  return {
    id: ANTHROPIC_PROVIDER_ID,
    async complete(request) {
      const prices = modelInfo(request.model);
      const params = toAnthropicRequest(request);
      const message = await client.messages.create(params).catch(throwProviderError);
      return toCompletionResult(message, {
        providerId: ANTHROPIC_PROVIDER_ID,
        model: request.model,
        prices,
        structured: request.outputSchema !== undefined,
      });
    },
    capabilities(model) {
      return {
        toolUse: true,
        structuredOutput: true,
        maxContextTokens: modelInfo(model).maxContextTokens,
      };
    },
  };
}
