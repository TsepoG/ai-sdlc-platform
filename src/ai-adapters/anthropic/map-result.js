// @ts-check
// Pure mapping from an Anthropic Messages API response to the vendor-neutral CompletionResult.
import { ProviderError } from '../../errors/index.js';

/** @import { CompletionResult, ContentBlock, ModelInfo, Usage } from '../../ai/index.js' */
/** @import { AnthropicMessage } from './types.js' */

const TOKENS_PER_MILLION = 1_000_000;
/** Cost is stored with six decimal places (numeric(12, 6)). */
const COST_SCALE = 1_000_000;

/** @type {Readonly<Record<string, CompletionResult['stopReason']>>} */
const STOP_REASONS = Object.freeze({
  end_turn: 'end',
  stop_sequence: 'end',
  tool_use: 'tool_call',
  max_tokens: 'max_tokens',
  model_context_window_exceeded: 'max_tokens',
  // A refusal, or a server-side pause the platform never asks for, ends the run as an error.
  refusal: 'error',
  pause_turn: 'error',
});

/**
 * Tokens and cost from the response usage. Cache tokens are counted at the full input price:
 * the platform does not turn prompt caching on, and if any appear the cost errs high, never low.
 * @param {AnthropicMessage['usage']} usage Anthropic usage.
 * @param {Readonly<ModelInfo>} prices Configured prices for the model.
 * @returns {Usage} Vendor-neutral usage.
 */
export function toUsage(usage, prices) {
  const inputTokens =
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  const outputTokens = usage.output_tokens;
  const dollars =
    (inputTokens * prices.inputUsdPerMTok + outputTokens * prices.outputUsdPerMTok) /
    TOKENS_PER_MILLION;
  return { inputTokens, outputTokens, costUsd: Math.round(dollars * COST_SCALE) / COST_SCALE };
}

/**
 * Map the response blocks the platform uses: text and tool calls. Thinking blocks are the
 * model's own working and are dropped.
 * @param {AnthropicMessage['content']} content Anthropic blocks.
 * @returns {ContentBlock[]} Vendor-neutral blocks.
 */
function toBlocks(content) {
  /** @type {ContentBlock[]} */
  const blocks = [];
  for (const block of content) {
    if (block.type === 'text') {
      blocks.push({ type: 'text', text: block.text });
    } else if (block.type === 'tool_use') {
      const input = /** @type {Record<string, unknown>} */ (block.input ?? {});
      blocks.push({ type: 'tool_call', id: block.id, name: block.name, input });
    }
  }
  return blocks;
}

/**
 * Turn the text of a structured-output response into one json block.
 * @param {ContentBlock[]} blocks Mapped blocks.
 * @returns {ContentBlock[]} The json block followed by any tool calls.
 * @throws {ProviderError} When the text is not JSON (retryable: a new attempt may succeed).
 */
function toJsonBlocks(blocks) {
  const text = blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ProviderError('The model returned structured output that is not JSON', {
      reason: 'invalid_output',
      retryable: true,
      cause: error,
    });
  }
  return [{ type: 'json', value }, ...blocks.filter((block) => block.type === 'tool_call')];
}

/**
 * Map a Messages API response to a CompletionResult.
 * @param {AnthropicMessage} message Anthropic response.
 * @param {{ providerId: string, model: string, prices: Readonly<ModelInfo>, structured: boolean }} context
 *   Provider ID, requested model, its prices, and whether structured output was requested.
 * @returns {CompletionResult} Vendor-neutral result.
 * @throws {ProviderError} When structured output was requested and completed but is not JSON.
 */
export function toCompletionResult(message, { providerId, model, prices, structured }) {
  const stopReason = Object.hasOwn(STOP_REASONS, message.stop_reason ?? '')
    ? STOP_REASONS[/** @type {string} */ (message.stop_reason)]
    : 'error';
  const blocks = toBlocks(message.content);
  return {
    content: structured && stopReason === 'end' ? toJsonBlocks(blocks) : blocks,
    stopReason,
    usage: toUsage(message.usage, prices),
    provider: providerId,
    model,
  };
}
