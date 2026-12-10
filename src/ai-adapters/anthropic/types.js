// @ts-check
// SDK types the adapter uses. Only this folder may refer to the vendor SDK.

/** @typedef {import('@anthropic-ai/sdk/resources/messages').MessageCreateParamsNonStreaming} AnthropicRequest */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').Message} AnthropicMessage */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').MessageParam} AnthropicMessageParam */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').ContentBlockParam} AnthropicBlockParam */
/** @typedef {import('@anthropic-ai/sdk/resources/messages').Tool} AnthropicTool */

/**
 * @typedef {object} AnthropicClient
 *   The part of the SDK client the adapter calls; tests inject a hand-written fake.
 * @property {{ create: (params: AnthropicRequest) => Promise<AnthropicMessage> }} messages Messages API.
 */

export {};
