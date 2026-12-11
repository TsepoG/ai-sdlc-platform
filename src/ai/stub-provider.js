// @ts-check

/** @import { CompletionRequest, CompletionResult, ContentBlock, ModelProvider, ProviderCapabilities } from './contracts.js' */

/** ID of the offline stub provider: the only provider that is not an external model. */
export const STUB_PROVIDER_ID = 'stub';
const DEFAULT_TEXT_REPLY = 'Stub reply.';
/** Nominal context size so callers that budget tokens have a number to work with. */
const STUB_MAX_CONTEXT_TOKENS = 200_000;

/** The text a placeholder string field holds. */
export const STUB_PLACEHOLDER_TEXT = 'Stub placeholder.';

/**
 * @typedef {object} StubProviderOptions
 * @property {string} [id] Provider ID (default `stub`).
 * @property {(request: CompletionRequest) => unknown} [reply] Produces the reply: the json value
 *   when `outputSchema` is set, otherwise the text (non-strings are serialised as JSON). Without
 *   it, a structured request gets a placeholder value that fits the schema.
 */

/**
 * A value that fits a JSON Schema: every property filled, one item per array, the first enum
 * value, and placeholder text for strings. Enough for the platform to run end to end offline.
 * @param {unknown} schema JSON Schema (the subset structured outputs use).
 * @returns {unknown} Placeholder value; `{}` for a schema it does not understand.
 */
export function placeholderFor(schema) {
  if (typeof schema !== 'object' || schema === null) {
    return {};
  }
  const node = /** @type {Record<string, unknown>} */ (schema);
  if (Array.isArray(node.anyOf) && node.anyOf.length > 0) {
    return placeholderFor(node.anyOf[0]);
  }
  if ('const' in node) {
    return node.const;
  }
  if (Array.isArray(node.enum) && node.enum.length > 0) {
    return node.enum[0];
  }
  return placeholderOfType(node);
}

/**
 * A placeholder for a schema node by its `type`.
 * @param {Record<string, unknown>} node Schema node without anyOf, const or enum.
 * @returns {unknown} Placeholder value.
 */
function placeholderOfType(node) {
  const type = Array.isArray(node.type) ? node.type.find((each) => each !== 'null') : node.type;
  switch (type) {
    case 'object': {
      const properties = /** @type {Record<string, unknown>} */ (node.properties ?? {});
      return Object.fromEntries(
        Object.entries(properties).map(([key, value]) => [key, placeholderFor(value)]),
      );
    }
    case 'array':
      return node.items === undefined ? [] : [placeholderFor(node.items)];
    case 'string':
      return STUB_PLACEHOLDER_TEXT;
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return false;
    default:
      return {};
  }
}

/**
 * @typedef {ModelProvider & { readonly requests: ReadonlyArray<CompletionRequest> }} StubProvider
 *   A ModelProvider that also exposes the requests it received.
 */

/**
 * Build the content blocks for a stub reply.
 * @param {CompletionRequest} request Request being answered.
 * @param {StubProviderOptions['reply']} reply Optional reply function.
 * @returns {ContentBlock[]} One json or text block.
 */
function replyContent(request, reply) {
  if (request.outputSchema !== undefined) {
    const value = reply === undefined ? placeholderFor(request.outputSchema) : reply(request);
    return [{ type: 'json', value }];
  }
  if (reply === undefined) {
    return [{ type: 'text', text: DEFAULT_TEXT_REPLY }];
  }
  const value = reply(request);
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }];
}

/**
 * Create a deterministic, offline ModelProvider for tests and for running without a real model.
 * It records every request and reports zero usage and cost.
 * @param {StubProviderOptions} [options] ID and reply function.
 * @returns {StubProvider} The stub provider.
 */
export function createStubProvider({ id = STUB_PROVIDER_ID, reply } = {}) {
  /** @type {CompletionRequest[]} */
  const requests = [];
  /** @type {ProviderCapabilities} */
  const capabilities = Object.freeze({
    toolUse: false,
    structuredOutput: true,
    maxContextTokens: STUB_MAX_CONTEXT_TOKENS,
  });
  return {
    id,
    get requests() {
      return Object.freeze([...requests]);
    },
    async complete(request) {
      requests.push(structuredClone(request));
      /** @type {CompletionResult} */
      const result = {
        content: replyContent(request, reply),
        stopReason: 'end',
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
        provider: id,
        model: request.model,
      };
      return result;
    },
    capabilities() {
      return { ...capabilities };
    },
  };
}
