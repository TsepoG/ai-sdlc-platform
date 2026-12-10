// @ts-check
// Pure mapping from the vendor-neutral CompletionRequest to an Anthropic Messages API request.

/** @import { CompletionRequest, Message, MessageBlock, ToolSpec } from '../../ai/index.js' */
/** @import { AnthropicBlockParam, AnthropicMessageParam, AnthropicRequest, AnthropicTool } from './types.js' */

/**
 * Map one conversation block. A `json` block (structured output sent back) goes as its text.
 * @param {MessageBlock} block Vendor-neutral block.
 * @returns {AnthropicBlockParam} Anthropic block.
 */
function toBlock(block) {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'tool_call':
      return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: block.toolCallId,
        content: block.content,
        is_error: block.isError,
      };
    default:
      return { type: 'text', text: JSON.stringify(block.value) };
  }
}

/**
 * Map one message.
 * @param {Message} message Vendor-neutral message.
 * @returns {AnthropicMessageParam} Anthropic message.
 */
function toMessage({ role, content }) {
  return { role, content: typeof content === 'string' ? content : content.map(toBlock) };
}

/**
 * Map a tool. `strict` makes the API guarantee the input matches the schema; platform tools
 * therefore declare `additionalProperties: false` and list every property in `required`.
 * @param {ToolSpec} tool Vendor-neutral tool.
 * @returns {AnthropicTool} Anthropic tool.
 */
function toTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: /** @type {AnthropicTool['input_schema']} */ ({ ...tool.inputSchema }),
    strict: true,
  };
}

/**
 * Build the Messages API request. Structured output uses the API's native JSON-schema output
 * format, so no forced "submit" tool is needed. Only the agent run ID leaves as metadata: it is an
 * opaque UUID that lets a provider-side log be matched to an AgentRun.
 * @param {CompletionRequest} request Vendor-neutral request.
 * @returns {AnthropicRequest} Anthropic request.
 */
export function toAnthropicRequest(request) {
  /** @type {AnthropicRequest} */
  const params = {
    model: request.model,
    max_tokens: request.maxTokens,
    messages: request.messages.map(toMessage),
    metadata: { user_id: request.metadata.agentRunId },
  };
  if (request.system !== undefined) {
    params.system = request.system;
  }
  if (request.tools !== undefined && request.tools.length > 0) {
    params.tools = request.tools.map(toTool);
  }
  if (request.outputSchema !== undefined) {
    params.output_config = { format: { type: 'json_schema', schema: { ...request.outputSchema } } };
  }
  return params;
}
