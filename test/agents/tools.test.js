// @ts-check
import { describe, expect, it } from 'vitest';
import {
  assertAllowListsReadOnly,
  authoriseToolCall,
  createToolRegistry,
  toolSpecsFor,
} from '../../src/agents/index.js';
import { StageConfigError } from '../../src/errors/index.js';
import { readTool, writeTool } from './tool-doubles.js';

const registry = createToolRegistry([readTool('read_doc'), writeTool('update_ticket')]);

describe('authoriseToolCall', () => {
  it('allows an allow-listed read tool', () => {
    expect(authoriseToolCall('read_doc', { registry, allowList: ['read_doc'] })).toMatchObject({
      allowed: true,
      tool: { name: 'read_doc' },
    });
  });

  it('refuses a tool missing from the stage allow-list', () => {
    expect(authoriseToolCall('read_doc', { registry, allowList: [] })).toEqual({
      allowed: false,
      reason: 'not_allowed',
    });
  });

  it('refuses a write tool even when the stage allow-lists it', () => {
    expect(authoriseToolCall('update_ticket', { registry, allowList: ['update_ticket'] })).toEqual({
      allowed: false,
      reason: 'write_tool',
    });
  });

  it('refuses an allow-listed tool the platform does not offer', () => {
    expect(authoriseToolCall('ghost', { registry, allowList: ['ghost'] })).toEqual({
      allowed: false,
      reason: 'unknown',
    });
  });
});

describe('toolSpecsFor', () => {
  it('offers only allow-listed, known, read-only tools', () => {
    const specs = toolSpecsFor({ registry, allowList: ['update_ticket', 'ghost', 'read_doc'] });

    expect(specs).toEqual([
      { name: 'read_doc', description: 'Read read_doc', inputSchema: expect.any(Object) },
    ]);
  });
});

describe('createToolRegistry', () => {
  it('is empty by default', () => {
    expect(createToolRegistry().size).toBe(0);
  });

  it('refuses two tools with the same name', () => {
    expect(() => createToolRegistry([readTool('a'), readTool('a')])).toThrow(/a/);
  });
});

describe('assertAllowListsReadOnly', () => {
  /**
   * A minimal stage with a tool allow-list.
   * @param {string[] | undefined} agentTools Allow-list.
   * @returns {import('../../src/stages/index.js').StageDefinition} Stage.
   */
  function stage(agentTools) {
    return /** @type {import('../../src/stages/index.js').StageDefinition} */ ({
      key: 'alpha',
      agentTools,
    });
  }

  it('accepts stages with read tools or no tools', () => {
    expect(() =>
      assertAllowListsReadOnly([stage(['read_doc']), stage(undefined)], registry),
    ).not.toThrow();
  });

  it('refuses a stage that allow-lists a write tool', () => {
    expect(() => assertAllowListsReadOnly([stage(['update_ticket'])], registry)).toThrow(
      /update_ticket" is a write tool/,
    );
  });

  it('refuses a stage that allow-lists an unknown tool', () => {
    expect(() => assertAllowListsReadOnly([stage(['ghost'])], registry)).toThrow(StageConfigError);
  });
});
