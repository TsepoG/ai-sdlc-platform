// @ts-check
import { describe, expect, it } from 'vitest';
import { parseModels } from '../../../src/ai/index.js';
import {
  ANTHROPIC_PROVIDER_ID,
  createAnthropicProvider,
} from '../../../src/ai-adapters/anthropic/index.js';
import { ConfigError, ProviderError } from '../../../src/errors/index.js';
import { runModelProviderContract } from '../../ai/provider-contract.js';
import { createFakeClient, fakeMessage } from './fake-client.js';

/** @import { CompletionRequest } from '../../../src/ai/index.js' */

const MODEL = 'test-model';
const MODELS = parseModels(`
anthropic:
  ${MODEL}: { inputUsdPerMTok: 2, outputUsdPerMTok: 10, maxContextTokens: 1000000 }
`);

/** @type {CompletionRequest} */
const REQUEST = {
  model: MODEL,
  system: 'You are a test fixture.',
  messages: [{ role: 'user', content: 'Say hello.' }],
  maxTokens: 100,
  metadata: { initiativeId: 'init-1', stageKey: 'brief', agentRunId: 'run-1' },
};

/**
 * A provider backed by a fake client.
 * @param {Parameters<typeof createFakeClient>[0]} [respond] Response function.
 * @returns {{ provider: import('../../../src/ai/index.js').ModelProvider, client: ReturnType<typeof createFakeClient> }}
 *   Provider and its fake client.
 */
function withFake(respond) {
  const client = createFakeClient(respond);
  return { provider: createAnthropicProvider({ models: MODELS, client }), client };
}

runModelProviderContract(() => withFake().provider, { model: MODEL });

describe('createAnthropicProvider', () => {
  it('has the id "anthropic"', () => {
    expect(withFake().provider.id).toBe(ANTHROPIC_PROVIDER_ID);
  });

  it('builds a real SDK client from the key, timeout and retries without calling the API', () => {
    const provider = createAnthropicProvider({
      models: MODELS,
      apiKey: 'test-key-placeholder',
      timeoutMs: 1000,
      maxRetries: 2,
    });

    expect(provider.id).toBe('anthropic');
  });

  it('refuses to build a real client without a key', () => {
    expect(() => createAnthropicProvider({ models: MODELS, timeoutMs: 1, maxRetries: 0 })).toThrow(
      ConfigError,
    );
  });

  it('reports tool use, structured output and the catalogue context size', () => {
    expect(withFake().provider.capabilities(MODEL)).toEqual({
      toolUse: true,
      structuredOutput: true,
      maxContextTokens: 1_000_000,
    });
  });

  it('refuses a model missing from the catalogue before calling the API', async () => {
    const { provider, client } = withFake();

    await expect(provider.complete({ ...REQUEST, model: 'unpriced' })).rejects.toMatchObject({
      reason: 'model_not_configured',
      retryable: false,
    });
    expect(client.requests).toHaveLength(0);
  });

  it('refuses capabilities for a model missing from the catalogue', () => {
    expect(() => withFake().provider.capabilities('unpriced')).toThrow(ProviderError);
  });
});

describe('request mapping', () => {
  it('maps model, system, max tokens, messages and the run ID', async () => {
    const { provider, client } = withFake();

    await provider.complete(REQUEST);

    expect(client.requests[0]).toEqual({
      model: MODEL,
      max_tokens: 100,
      system: 'You are a test fixture.',
      messages: [{ role: 'user', content: 'Say hello.' }],
      metadata: { user_id: 'run-1' },
    });
  });

  it('leaves system and tools out when there are none', async () => {
    const { provider, client } = withFake();

    await provider.complete({ ...REQUEST, system: undefined, tools: [] });

    expect(client.requests[0]).not.toHaveProperty('system');
    expect(client.requests[0]).not.toHaveProperty('tools');
  });

  it('sends structured output as the native JSON schema output format', async () => {
    const { provider, client } = withFake();
    const outputSchema = { type: 'object', properties: { a: { type: 'string' } } };

    await provider.complete({ ...REQUEST, outputSchema });

    expect(client.requests[0].output_config).toEqual({
      format: { type: 'json_schema', schema: outputSchema },
    });
  });

  it('sends tools as strict custom tools', async () => {
    const { provider, client } = withFake();
    const inputSchema = { type: 'object', properties: {}, additionalProperties: false };

    await provider.complete({
      ...REQUEST,
      tools: [{ name: 'read_doc', description: 'Read a doc', inputSchema }],
    });

    expect(client.requests[0].tools).toEqual([
      { name: 'read_doc', description: 'Read a doc', input_schema: inputSchema, strict: true },
    ]);
  });

  it('maps text, tool calls, tool results and json blocks in the conversation', async () => {
    const { provider, client } = withFake();

    await provider.complete({
      ...REQUEST,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Go.' }] },
        {
          role: 'assistant',
          content: [
            { type: 'json', value: { a: 1 } },
            { type: 'tool_call', id: 'call-1', name: 'read_doc', input: { id: 'x' } },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', toolCallId: 'call-1', content: 'nope', isError: true }],
        },
      ],
    });

    expect(client.requests[0].messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Go.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '{"a":1}' },
          { type: 'tool_use', id: 'call-1', name: 'read_doc', input: { id: 'x' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'nope', is_error: true }],
      },
    ]);
  });
});

describe('result mapping', () => {
  it('maps text and tool use blocks and drops thinking', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        stopReason: 'tool_use',
        content: [
          { type: 'thinking', thinking: '', signature: 'sig' },
          { type: 'text', text: 'Let me look.', citations: null },
          { type: 'tool_use', id: 'call-1', name: 'read_doc', input: { id: 'x' } },
        ],
      }),
    );

    const result = await provider.complete(REQUEST);

    expect(result.content).toEqual([
      { type: 'text', text: 'Let me look.' },
      { type: 'tool_call', id: 'call-1', name: 'read_doc', input: { id: 'x' } },
    ]);
    expect(result.stopReason).toBe('tool_call');
  });

  it('treats a tool call without input as an empty input', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        stopReason: 'tool_use',
        content: [{ type: 'tool_use', id: 'c', name: 'n', input: null }],
      }),
    );

    expect((await provider.complete(REQUEST)).content).toEqual([
      { type: 'tool_call', id: 'c', name: 'n', input: {} },
    ]);
  });

  it('parses structured output into one json block', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        content: [
          { type: 'text', text: '{"a":', citations: null },
          { type: 'text', text: '1}', citations: null },
        ],
      }),
    );

    const result = await provider.complete({ ...REQUEST, outputSchema: { type: 'object' } });

    expect(result.content).toEqual([{ type: 'json', value: { a: 1 } }]);
  });

  it('keeps tool calls after the json block', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        content: [
          { type: 'text', text: '{}', citations: null },
          { type: 'tool_use', id: 'c', name: 'n', input: {} },
        ],
      }),
    );

    const result = await provider.complete({ ...REQUEST, outputSchema: { type: 'object' } });

    expect(result.content).toEqual([
      { type: 'json', value: {} },
      { type: 'tool_call', id: 'c', name: 'n', input: {} },
    ]);
  });

  it('refuses structured output that is not JSON, as retryable', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, { content: [{ type: 'text', text: 'not json', citations: null }] }),
    );

    await expect(
      provider.complete({ ...REQUEST, outputSchema: { type: 'object' } }),
    ).rejects.toMatchObject({ reason: 'invalid_output', retryable: true });
  });

  it('leaves cut-off structured output as text with stop reason max_tokens', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        stopReason: 'max_tokens',
        content: [{ type: 'text', text: '{"a":', citations: null }],
      }),
    );

    const result = await provider.complete({ ...REQUEST, outputSchema: { type: 'object' } });

    expect(result).toMatchObject({
      stopReason: 'max_tokens',
      content: [{ type: 'text', text: '{"a":' }],
    });
  });

  it.each([
    ['end_turn', 'end'],
    ['stop_sequence', 'end'],
    ['tool_use', 'tool_call'],
    ['max_tokens', 'max_tokens'],
    ['model_context_window_exceeded', 'max_tokens'],
    ['refusal', 'error'],
    ['pause_turn', 'error'],
    ['something_new', 'error'],
    [null, 'error'],
  ])('maps stop reason %s to %s', async (stopReason, expected) => {
    const { provider } = withFake((params) => fakeMessage(params, { stopReason }));

    expect((await provider.complete(REQUEST)).stopReason).toBe(expected);
  });

  it('computes cost from the configured prices', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, { usage: { input_tokens: 10_000, output_tokens: 2_000 } }),
    );

    const { usage } = await provider.complete(REQUEST);

    // 10,000 x $2/M + 2,000 x $10/M = $0.02 + $0.02
    expect(usage).toEqual({ inputTokens: 10_000, outputTokens: 2_000, costUsd: 0.04 });
  });

  it('counts cache tokens as input at the full input price', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, {
        usage: {
          input_tokens: 100,
          output_tokens: 0,
          cache_creation_input_tokens: 400,
          cache_read_input_tokens: 500,
        },
      }),
    );

    const { usage } = await provider.complete(REQUEST);

    expect(usage).toEqual({ inputTokens: 1000, outputTokens: 0, costUsd: 0.002 });
  });

  it('rounds cost to six decimal places', async () => {
    const { provider } = withFake((params) =>
      fakeMessage(params, { usage: { input_tokens: 1, output_tokens: 1 } }),
    );

    // $0.000002 + $0.00001 = $0.000012
    expect((await provider.complete(REQUEST)).usage.costUsd).toBeCloseTo(0.000012, 9);
  });
});
