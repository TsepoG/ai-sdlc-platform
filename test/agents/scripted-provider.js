// @ts-check
// A ModelProvider double that answers with scripted results, in order, and records requests.

/** @import { CompletionRequest, CompletionResult, ContentBlock, ModelProvider } from '../../src/ai/index.js' */

/**
 * @typedef {object} Step
 * @property {ContentBlock[]} content Blocks to return.
 * @property {CompletionResult['stopReason']} [stopReason] Stop reason (default end).
 * @property {number} [costUsd] Cost of this call (default 0.01).
 */

/**
 * Create a scripted provider.
 * @param {Array<Step | ((request: CompletionRequest) => Step)>} script One entry per call.
 * @param {{ id?: string }} [options] Provider ID (default `scripted`).
 * @returns {ModelProvider & { requests: CompletionRequest[] }} The provider.
 */
export function createScriptedProvider(script, { id = 'scripted' } = {}) {
  /** @type {CompletionRequest[]} */
  const requests = [];
  return {
    id,
    requests,
    async complete(request) {
      requests.push(structuredClone(request));
      const entry = script[requests.length - 1];
      if (entry === undefined) {
        throw new Error(`Scripted provider has no answer for call ${requests.length}`);
      }
      const step = typeof entry === 'function' ? entry(request) : entry;
      return {
        content: step.content,
        stopReason: step.stopReason ?? 'end',
        usage: { inputTokens: 100, outputTokens: 20, costUsd: step.costUsd ?? 0.01 },
        provider: id,
        model: request.model,
      };
    },
    capabilities() {
      return { toolUse: true, structuredOutput: true, maxContextTokens: 1000 };
    },
  };
}

/**
 * A tool-call block.
 * @param {string} name Tool name.
 * @param {string} [id] Call ID.
 * @returns {ContentBlock} Block.
 */
export function toolCall(name, id = `call-${name}`) {
  return { type: 'tool_call', id, name, input: {} };
}
