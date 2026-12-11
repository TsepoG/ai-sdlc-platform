// @ts-check
// Hand-written tool doubles that record their calls.

/** @import { AgentTool } from '../../src/agents/index.js' */

const EMPTY_SCHEMA = Object.freeze({
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
});

/**
 * A read-only tool that records its calls and answers with a fixed text.
 * @param {string} name Tool name.
 * @param {(input: Record<string, unknown>) => Promise<string>} [run] What it does.
 * @returns {AgentTool & { calls: Record<string, unknown>[] }} The tool.
 */
export function readTool(name, run = async () => `${name} result`) {
  /** @type {Record<string, unknown>[]} */
  const calls = [];
  return {
    name,
    description: `Read ${name}`,
    inputSchema: EMPTY_SCHEMA,
    access: 'read',
    calls,
    async run(input) {
      calls.push(input);
      return run(input);
    },
  };
}

/**
 * A write tool that records its calls; agents must never cause it to run.
 * @param {string} name Tool name.
 * @returns {AgentTool & { calls: Record<string, unknown>[] }} The tool.
 */
export function writeTool(name) {
  return { ...readTool(name), access: 'write' };
}
