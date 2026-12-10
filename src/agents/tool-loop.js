// @ts-check
import { AgentRunError } from '../errors/index.js';
import { authoriseToolCall, toolSpecsFor } from './tools.js';

/** @import { CompletionMetadata, CompletionResult, ContentBlock, ModelCall, ModelProvider, ToolResultBlock, Usage } from '../ai/index.js' */
/** @import { ToolContext, ToolRegistry } from './tools.js' */

/** What the model is told when a call is refused; it names nothing about why. */
const REFUSED_MESSAGE = 'This tool is not available to you.';
/** What the model is told when an allowed tool throws; the error itself is not shown. */
const FAILED_MESSAGE = 'The tool failed.';

/**
 * @typedef {object} ToolRefusal
 * @property {string} name Tool the model asked for.
 * @property {'not_allowed' | 'unknown' | 'write_tool'} reason Why it was refused.
 */

/**
 * @typedef {object} ModelCallerOptions
 * @property {ModelProvider} provider Provider the route resolved to.
 * @property {string} model Model the route resolved to.
 * @property {CompletionMetadata} metadata Where the calls come from.
 * @property {ToolRegistry} registry Tools the platform offers.
 * @property {ReadonlyArray<string>} allowList The stage's tool allow-list.
 * @property {number} maxToolTurns Most rounds of tool calls in one model call.
 * @property {(refusal: ToolRefusal) => void} onToolRefused Told of every refused call (for audit).
 */

/**
 * @typedef {object} ModelCaller
 * @property {(call: ModelCall) => Promise<CompletionResult>} callModel Call the model, running
 *   allowed tool calls until it finishes.
 * @property {() => Usage} usage Tokens and cost of every call so far, including failed runs.
 */

/**
 * Add usage.
 * @param {Usage} total Running total.
 * @param {Usage} more Usage to add.
 * @returns {Usage} The sum.
 */
function addUsage(total, more) {
  return {
    inputTokens: total.inputTokens + more.inputTokens,
    outputTokens: total.outputTokens + more.outputTokens,
    costUsd: total.costUsd + more.costUsd,
  };
}

/**
 * Refuse a finished call that did not end normally.
 * @param {CompletionResult} result Model result.
 * @returns {void}
 * @throws {AgentRunError} When the model stopped with an error or ran out of output tokens.
 */
function assertUsable(result) {
  if (result.stopReason === 'error') {
    throw new AgentRunError('The model stopped with an error or refused', {
      reason: 'model_stopped',
      retryable: false,
    });
  }
  if (result.stopReason === 'max_tokens') {
    throw new AgentRunError('The model ran out of output tokens before finishing', {
      reason: 'output_cut_off',
      retryable: false,
    });
  }
}

/**
 * Create the model caller an agent drafts with. It adds the routed model, metadata and the
 * stage's tools to each request, and runs a tool call only when `authoriseToolCall` allows it:
 * anything else gets an error result and is reported, never run.
 * @param {ModelCallerOptions} options Provider, route, tools and limits.
 * @returns {ModelCaller} The caller.
 */
export function createModelCaller(options) {
  const { provider, model, metadata, registry, allowList, maxToolTurns, onToolRefused } = options;
  const tools = toolSpecsFor({ registry, allowList });
  /** @type {ToolContext} */
  const toolContext = {
    initiativeId: metadata.initiativeId,
    stageKey: metadata.stageKey,
    agentRunId: metadata.agentRunId,
  };
  /** @type {Usage} */
  let total = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

  /**
   * Run one tool call, or refuse it.
   * @param {Extract<ContentBlock, { type: 'tool_call' }>} call Tool call.
   * @returns {Promise<ToolResultBlock>} Its result.
   */
  async function runToolCall(call) {
    const decision = authoriseToolCall(call.name, { registry, allowList });
    if (!decision.allowed) {
      onToolRefused({ name: call.name, reason: decision.reason });
      return { type: 'tool_result', toolCallId: call.id, content: REFUSED_MESSAGE, isError: true };
    }
    try {
      const content = await decision.tool.run(call.input, toolContext);
      return { type: 'tool_result', toolCallId: call.id, content, isError: false };
    } catch {
      // The tool's error may carry internal detail; the model only learns that it failed.
      return { type: 'tool_result', toolCallId: call.id, content: FAILED_MESSAGE, isError: true };
    }
  }

  return {
    async callModel(call) {
      // Only the fields an agent may set: tools always come from the stage's allow-list.
      const { system, outputSchema, maxTokens } = call;
      const messages = [...call.messages];
      for (let turn = 0; turn <= maxToolTurns; turn += 1) {
        const result = await provider.complete({
          ...(system === undefined ? {} : { system }),
          messages,
          ...(outputSchema === undefined ? {} : { outputSchema }),
          maxTokens,
          model,
          metadata,
          ...(tools.length > 0 ? { tools } : {}),
        });
        total = addUsage(total, result.usage);
        if (result.stopReason !== 'tool_call') {
          assertUsable(result);
          return result;
        }
        const calls = result.content.filter((block) => block.type === 'tool_call');
        const results = [];
        for (const each of calls) {
          results.push(await runToolCall(each));
        }
        messages.push({ role: 'assistant', content: result.content });
        messages.push({ role: 'user', content: results });
      }
      throw new AgentRunError(`The model made more than ${maxToolTurns} rounds of tool calls`, {
        reason: 'tool_turn_limit',
        retryable: false,
      });
    },
    usage: () => ({ ...total }),
  };
}
