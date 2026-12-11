// @ts-check
// A hand-written stand-in for the Anthropic SDK client: no network, records every request.

/** @import { AnthropicClient } from '../../../src/ai-adapters/anthropic/index.js' */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').MessageCreateParamsNonStreaming} AnthropicRequest */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').Message} AnthropicMessage */

/**
 * @typedef {object} FakeReply
 * @property {Array<Record<string, unknown>>} [content] Response blocks.
 * @property {string | null} [stopReason] Stop reason.
 * @property {Partial<AnthropicMessage['usage']>} [usage] Usage fields.
 */

/**
 * Build a Messages API response for the request.
 * @param {AnthropicRequest} params Request.
 * @param {FakeReply} reply What to answer.
 * @returns {AnthropicMessage} Response.
 */
export function fakeMessage(params, { content, stopReason = 'end_turn', usage = {} } = {}) {
  const message = {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model: params.model,
    content: content ?? defaultContent(params),
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    diagnostics: null,
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      ...usage,
    },
  };
  return /** @type {AnthropicMessage} */ (/** @type {unknown} */ (message));
}

/**
 * A text reply, or a JSON reply when structured output was requested.
 * @param {AnthropicRequest} params Request.
 * @returns {Array<Record<string, unknown>>} Blocks.
 */
function defaultContent(params) {
  const text = params.output_config?.format ? '{"greeting":"hello"}' : 'Hello.';
  return [{ type: 'text', text, citations: null }];
}

/**
 * Create a fake client.
 * @param {(params: AnthropicRequest) => AnthropicMessage | Promise<AnthropicMessage>} [respond]
 *   Produces the response, or throws to simulate an SDK error.
 * @returns {AnthropicClient & { requests: AnthropicRequest[] }} Fake client and its requests.
 */
export function createFakeClient(respond = (params) => fakeMessage(params)) {
  /** @type {AnthropicRequest[]} */
  const requests = [];
  return {
    requests,
    messages: {
      async create(params) {
        requests.push(structuredClone(params));
        return respond(params);
      },
    },
  };
}
