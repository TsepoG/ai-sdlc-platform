// @ts-check
// Tools a stage agent may call, and the rules that decide whether a call runs. Pure.
import { StageConfigError } from '../errors/index.js';

/** @import { ToolSpec } from '../ai/index.js' */
/** @import { StageDefinition } from '../stages/index.js' */

/**
 * @typedef {object} ToolContext
 * @property {string} initiativeId Initiative the run is for.
 * @property {string} stageKey Stage being drafted.
 * @property {string} agentRunId Agent run making the call.
 */

/**
 * @typedef {object} AgentTool
 * @property {string} name Name the model calls it by.
 * @property {string} description What it does, for the model.
 * @property {Record<string, unknown>} inputSchema JSON Schema of its input (strict: no extra keys).
 * @property {'read' | 'write'} access Whether it only reads or changes something. Agents are
 *   read-only: a write tool is never run for an agent, even if a stage allow-lists it.
 * @property {(input: Record<string, unknown>, context: ToolContext) => Promise<string>} run
 *   Run the tool; its output goes back to the model as untrusted data.
 */

/**
 * @typedef {{ allowed: true, tool: AgentTool }
 *   | { allowed: false, reason: 'not_allowed' | 'unknown' | 'write_tool' }} ToolDecision
 *   Whether a tool call may run, and why not.
 */

/** @typedef {ReadonlyMap<string, Readonly<AgentTool>>} ToolRegistry */

/**
 * Index the tools the platform offers by name.
 * @param {ReadonlyArray<AgentTool>} [tools] Tools.
 * @returns {ToolRegistry} Registry.
 * @throws {Error} When two tools share a name (a programming error).
 */
export function createToolRegistry(tools = []) {
  /** @type {Map<string, Readonly<AgentTool>>} */
  const registry = new Map();
  for (const tool of tools) {
    if (registry.has(tool.name)) {
      throw new Error(`Two agent tools are named "${tool.name}"`);
    }
    registry.set(tool.name, Object.freeze({ ...tool }));
  }
  return registry;
}

/**
 * Decide whether a tool call may run: it must be on the stage's allow-list, be a tool the
 * platform offers, and only read. Model output is untrusted, so every call is checked.
 * @param {string} name Tool the model asked for.
 * @param {{ registry: ToolRegistry, allowList: ReadonlyArray<string> }} rules Offered tools and the
 *   stage's allow-list.
 * @returns {ToolDecision} The decision.
 */
export function authoriseToolCall(name, { registry, allowList }) {
  if (!allowList.includes(name)) {
    return { allowed: false, reason: 'not_allowed' };
  }
  const tool = registry.get(name);
  if (tool === undefined) {
    return { allowed: false, reason: 'unknown' };
  }
  if (tool.access !== 'read') {
    return { allowed: false, reason: 'write_tool' };
  }
  return { allowed: true, tool };
}

/**
 * The tools to offer the model for a stage: allow-listed, known and read-only.
 * @param {{ registry: ToolRegistry, allowList: ReadonlyArray<string> }} rules Offered tools and the
 *   stage's allow-list.
 * @returns {ToolSpec[]} Tool specs, in allow-list order.
 */
export function toolSpecsFor({ registry, allowList }) {
  return allowList.flatMap((name) => {
    const decision = authoriseToolCall(name, { registry, allowList });
    return decision.allowed
      ? [
          {
            name: decision.tool.name,
            description: decision.tool.description,
            inputSchema: decision.tool.inputSchema,
          },
        ]
      : [];
  });
}

/**
 * Refuse, at start-up, a stage that allow-lists a tool the platform does not offer or a write
 * tool. The runtime refuses such calls anyway; this makes the mistake visible early.
 * @param {ReadonlyArray<StageDefinition>} stages Loaded stages.
 * @param {ToolRegistry} registry Offered tools.
 * @returns {void}
 * @throws {StageConfigError} Naming each bad entry.
 */
export function assertAllowListsReadOnly(stages, registry) {
  const issues = stages.flatMap((stage) =>
    (stage.agentTools ?? []).flatMap((name, index) => {
      const decision = authoriseToolCall(name, { registry, allowList: [name] });
      return decision.allowed
        ? []
        : [
            {
              source: stage.key,
              path: `agentTools.${index}`,
              message:
                decision.reason === 'write_tool'
                  ? `"${name}" is a write tool; agents are read-only`
                  : `"${name}" is not a tool the platform offers`,
            },
          ];
    }),
  );
  if (issues.length > 0) {
    throw new StageConfigError(issues);
  }
}
