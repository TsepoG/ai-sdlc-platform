// @ts-check
import { describe, expect, it } from 'vitest';
import { createModelCaller, createToolRegistry } from '../../src/agents/index.js';
import { AgentRunError, ProviderError } from '../../src/errors/index.js';
import { createScriptedProvider, toolCall } from './scripted-provider.js';
import { readTool, writeTool } from './tool-doubles.js';

/** @import { ModelProvider } from '../../src/ai/index.js' */
/** @import { ToolRefusal } from '../../src/agents/index.js' */

const METADATA = { initiativeId: 'init-1', stageKey: 'brief', agentRunId: 'run-1' };
const CALL = {
  system: 'sys',
  messages: [{ role: /** @type {const} */ ('user'), content: 'go' }],
  maxTokens: 100,
};

/**
 * A caller over the given provider and tools.
 * @param {ModelProvider} provider Provider.
 * @param {{ tools?: import('../../src/agents/index.js').AgentTool[], allowList?: string[], maxToolTurns?: number }} [options]
 *   Tools offered, the stage allow-list and the turn limit.
 * @returns {{ caller: import('../../src/agents/index.js').ModelCaller, refusals: ToolRefusal[] }}
 *   The caller and the refusals it reported.
 */
function callerFor(provider, { tools = [], allowList = [], maxToolTurns = 3 } = {}) {
  /** @type {ToolRefusal[]} */
  const refusals = [];
  const caller = createModelCaller({
    provider,
    model: 'routed-model',
    metadata: METADATA,
    registry: createToolRegistry(tools),
    allowList,
    maxToolTurns,
    onToolRefused: (refusal) => refusals.push(refusal),
  });
  return { caller, refusals };
}

describe('createModelCaller', () => {
  it('adds the routed model and metadata and sends no tools when none are allowed', async () => {
    const provider = createScriptedProvider([{ content: [{ type: 'text', text: 'done' }] }]);
    const { caller } = callerFor(provider);

    const result = await caller.callModel(CALL);

    expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
    expect(provider.requests[0]).toEqual({ ...CALL, model: 'routed-model', metadata: METADATA });
  });

  it('passes on only the fields an agent may set, never tools of its own', async () => {
    const provider = createScriptedProvider([{ content: [] }]);
    const { caller } = callerFor(provider);
    const schema = { type: 'object' };
    const call = {
      ...CALL,
      outputSchema: schema,
      tools: [{ name: 'smuggled', description: 'not allowed', inputSchema: {} }],
      model: 'agent-chosen-model',
    };

    await caller.callModel(call);

    expect(provider.requests[0]).toEqual({
      ...CALL,
      outputSchema: schema,
      model: 'routed-model',
      metadata: METADATA,
    });
  });

  it('sends no system prompt when the agent gives none', async () => {
    const provider = createScriptedProvider([{ content: [] }]);
    const { caller } = callerFor(provider);

    await caller.callModel({ messages: CALL.messages, maxTokens: 100 });

    expect(provider.requests[0]).not.toHaveProperty('system');
  });

  it('offers only the allowed read tools to the model', async () => {
    const provider = createScriptedProvider([{ content: [] }]);
    const { caller } = callerFor(provider, {
      tools: [readTool('read_doc'), writeTool('update_ticket')],
      allowList: ['read_doc', 'update_ticket'],
    });

    await caller.callModel(CALL);

    expect(provider.requests[0].tools?.map((tool) => tool.name)).toEqual(['read_doc']);
  });

  it('runs an allowed read tool and sends its result back', async () => {
    const tool = readTool('read_doc');
    const provider = createScriptedProvider([
      { content: [toolCall('read_doc')], stopReason: 'tool_call' },
      { content: [{ type: 'text', text: 'done' }] },
    ]);
    const { caller } = callerFor(provider, { tools: [tool], allowList: ['read_doc'] });

    await caller.callModel(CALL);

    expect(tool.calls).toHaveLength(1);
    expect(provider.requests[1].messages.slice(1)).toEqual([
      { role: 'assistant', content: [toolCall('read_doc')] },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolCallId: 'call-read_doc',
            content: 'read_doc result',
            isError: false,
          },
        ],
      },
    ]);
  });

  it('refuses a write tool the model asks for, never runs it, and reports it', async () => {
    const tool = writeTool('update_ticket');
    const provider = createScriptedProvider([
      { content: [toolCall('update_ticket')], stopReason: 'tool_call' },
      { content: [{ type: 'text', text: 'done' }] },
    ]);
    const { caller, refusals } = callerFor(provider, {
      tools: [tool],
      allowList: ['update_ticket'],
    });

    await caller.callModel(CALL);

    expect(tool.calls).toHaveLength(0);
    expect(refusals).toEqual([{ name: 'update_ticket', reason: 'write_tool' }]);
    expect(provider.requests[1].messages.at(-1)?.content).toEqual([
      expect.objectContaining({ isError: true, content: 'This tool is not available to you.' }),
    ]);
  });

  it('refuses a tool missing from the allow-list, never runs it, and reports it', async () => {
    const tool = readTool('read_doc');
    const provider = createScriptedProvider([
      { content: [toolCall('read_doc')], stopReason: 'tool_call' },
      { content: [] },
    ]);
    const { caller, refusals } = callerFor(provider, { tools: [tool], allowList: [] });

    await caller.callModel(CALL);

    expect(tool.calls).toHaveLength(0);
    expect(refusals).toEqual([{ name: 'read_doc', reason: 'not_allowed' }]);
  });

  it('tells the model only that a tool failed, not why', async () => {
    const tool = readTool('read_doc', async () => {
      throw new Error('internal detail');
    });
    const provider = createScriptedProvider([
      { content: [toolCall('read_doc')], stopReason: 'tool_call' },
      { content: [] },
    ]);
    const { caller } = callerFor(provider, { tools: [tool], allowList: ['read_doc'] });

    await caller.callModel(CALL);

    expect(provider.requests[1].messages.at(-1)?.content).toEqual([
      expect.objectContaining({ isError: true, content: 'The tool failed.' }),
    ]);
  });

  it('stops after the tool-turn limit, without retrying', async () => {
    const loop = {
      content: [toolCall('read_doc')],
      stopReason: /** @type {const} */ ('tool_call'),
    };
    const provider = createScriptedProvider([loop, loop, loop]);
    const { caller } = callerFor(provider, {
      tools: [readTool('read_doc')],
      allowList: ['read_doc'],
      maxToolTurns: 2,
    });

    await expect(caller.callModel(CALL)).rejects.toMatchObject({
      reason: 'tool_turn_limit',
      retryable: false,
    });
    expect(provider.requests).toHaveLength(3);
  });

  it.each([
    ['error', 'model_stopped'],
    ['max_tokens', 'output_cut_off'],
  ])('fails a call that stops with %s as %s', async (stopReason, reason) => {
    const provider = createScriptedProvider([
      { content: [], stopReason: /** @type {'error' | 'max_tokens'} */ (stopReason) },
    ]);

    await expect(callerFor(provider).caller.callModel(CALL)).rejects.toThrow(
      expect.objectContaining({ reason }),
    );
  });

  it('adds up usage across calls, including a call that then fails', async () => {
    const provider = createScriptedProvider([
      { content: [toolCall('read_doc')], stopReason: 'tool_call', costUsd: 0.02 },
      { content: [], stopReason: 'max_tokens', costUsd: 0.03 },
    ]);
    const { caller } = callerFor(provider, {
      tools: [readTool('read_doc')],
      allowList: ['read_doc'],
    });

    await expect(caller.callModel(CALL)).rejects.toThrow(AgentRunError);

    expect(caller.usage()).toEqual({ inputTokens: 200, outputTokens: 40, costUsd: 0.05 });
  });

  it('passes provider errors through unchanged', async () => {
    const failure = new ProviderError('down', { reason: 'overloaded', retryable: true });
    /** @type {ModelProvider} */
    const provider = {
      id: 'failing',
      complete: async () => {
        throw failure;
      },
      capabilities: () => ({ toolUse: true, structuredOutput: true, maxContextTokens: 1 }),
    };

    await expect(callerFor(provider).caller.callModel(CALL)).rejects.toBe(failure);
  });
});
