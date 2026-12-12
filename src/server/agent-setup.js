// @ts-check
// Build the agent runtime at startup: model catalogue, routing, providers, tools and agents,
// each checked before the service starts. The Anthropic provider is registered only while
// external models are allowed (config refuses that wherever data may be live, ADR 0009) and the
// key has the shape of a real one.
import { readFile } from 'node:fs/promises';
import {
  assertAllowListsReadOnly,
  createAgentRunHandler,
  createToolRegistry,
} from '../agents/index.js';
import {
  BRIEF_AGENT_KEY,
  createBriefAgent,
  loadBriefTemplate,
  loadOrganisationContext,
} from '../agents/brief/index.js';
import {
  createProviderRegistry,
  createStubProvider,
  findModel,
  parseModels,
  parseRouting,
  STUB_PROVIDER_ID,
} from '../ai/index.js';
import {
  createAnthropicProvider,
  looksLikeAnthropicApiKey,
} from '../ai-adapters/anthropic/index.js';
import { ConfigError } from '../errors/index.js';
import { createAgentRunStore } from '../initiatives/index.js';

/** @import { StageAgent, ModelCatalogue, ProviderRegistry } from '../ai/index.js' */
/** @import { AgentRuntimeDeps } from '../agents/index.js' */
/** @import { JobHandlerWithFailure } from '../jobs/index.js' */
/** @import { StageDefinition } from '../stages/index.js' */

/**
 * @typedef {object} AgentSetupDeps
 * @property {import('../config/index.js').Config} config Validated configuration.
 * @property {ReadonlyArray<StageDefinition>} stages Loaded stages.
 * @property {import('pg').Pool} pool Database pool.
 * @property {import('../content/index.js').ContentStore} contentStore Content store.
 * @property {import('pino').Logger} logger Logger.
 */

/**
 * @typedef {object} AgentSetup
 * @property {AgentRuntimeDeps} runtime Runtime dependencies.
 * @property {JobHandlerWithFailure} handler The agent-run job handler.
 * @property {boolean} externalModelActive Whether drafts really go to an external model: allowed
 *   by config and a usable key.
 */

/**
 * Read a configuration file.
 * @param {string} path File path.
 * @returns {Promise<string>} Its text.
 * @throws {ConfigError} When it cannot be read.
 */
async function readConfigFile(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    throw new ConfigError(`Configuration file ${path} cannot be read`, { cause: error });
  }
}

/**
 * Enabled stages with a step the agent drafts: their agent must exist and their route must be
 * usable.
 * @param {ReadonlyArray<StageDefinition>} stages Stages.
 * @returns {StageDefinition[]} Stages that use an agent.
 */
function draftingStages(stages) {
  return stages.filter(
    (stage) =>
      stage.enabled &&
      stage.steps.some((step) => step.type === 'work' && step.agentDrafts === true),
  );
}

/**
 * Refuse to start when an enabled stage's agent is missing, or its route resolves to a model
 * without prices in the catalogue (so no run could record its cost).
 * @param {ReadonlyArray<StageDefinition>} stages Stages.
 * @param {{ agents: ReadonlyMap<string, StageAgent>, providers: ProviderRegistry, models: ModelCatalogue }} setup
 *   Agents, providers and the catalogue.
 * @returns {void}
 * @throws {ConfigError} When a stage cannot run its agent.
 */
function assertStagesRunnable(stages, { agents, providers, models }) {
  for (const stage of draftingStages(stages)) {
    if (!agents.has(stage.agent)) {
      throw new ConfigError(
        `Stage "${stage.key}" names agent "${stage.agent}", which is not registered`,
      );
    }
    const { provider, model } = providers.resolve(stage.key);
    if (provider.id !== STUB_PROVIDER_ID && findModel(models, provider.id, model) === undefined) {
      throw new ConfigError(
        `Stage "${stage.key}" routes to ${provider.id} model "${model}", which has no prices in the model catalogue`,
      );
    }
  }
}

/**
 * The template version routing names for the stage an agent drafts for, or the agent's default.
 * Found through the stage configuration, so no stage key is named here.
 * @param {ReadonlyArray<StageDefinition>} stages Loaded stages.
 * @param {import('../ai/index.js').Routing} routing Routing.
 * @param {string} agentKey Agent.
 * @returns {string | undefined} Template version, if routing names one.
 */
function agentTemplate(stages, routing, agentKey) {
  const stage = stages.find((each) => each.agent === agentKey);
  return stage === undefined ? undefined : routing.stages[stage.key]?.template;
}

/**
 * Whether external models are really used: config allows them and the key looks real. A key that
 * is still the generated placeholder means the stub, with one warning that never shows the value.
 * @param {import('../config/index.js').AiConfig} ai Model settings.
 * @param {import('pino').Logger} logger Logger.
 * @returns {boolean} Whether to register and route to the external provider.
 */
function externalModelActive(ai, logger) {
  if (!ai.allowExternalModel) {
    return false;
  }
  if (looksLikeAnthropicApiKey(ai.anthropicApiKey)) {
    return true;
  }
  logger.warn(
    { setting: 'ANTHROPIC_API_KEY' },
    'ALLOW_EXTERNAL_MODEL is true but ANTHROPIC_API_KEY does not look like an Anthropic key ' +
      '(is the secret still the generated placeholder?); every stage uses the stub',
  );
  return false;
}

/**
 * Build the agent runtime and its job handler.
 * @param {AgentSetupDeps} deps Dependencies.
 * @returns {Promise<AgentSetup>} Runtime and handler.
 * @throws {ConfigError | import('../errors/index.js').RoutingError} When configuration is invalid.
 */
export async function createAgentSetup({ config, stages, pool, contentStore, logger }) {
  const { ai } = config;
  const allowExternal = externalModelActive(ai, logger);
  const models = parseModels(await readConfigFile(ai.modelsFile));
  const routing = parseRouting(await readConfigFile(ai.routingFile), {
    BRIEF_MODEL: ai.briefModel,
  });
  const providers = createProviderRegistry(routing, { allowExternal });
  providers.register(createStubProvider());
  if (allowExternal) {
    providers.register(
      createAnthropicProvider({
        models,
        apiKey: ai.anthropicApiKey,
        timeoutMs: ai.timeoutMs,
        maxRetries: ai.maxRetries,
      }),
    );
  }
  const tools = createToolRegistry();
  assertAllowListsReadOnly(stages, tools);
  const brief = createBriefAgent(
    await loadBriefTemplate(ai.templatesDir, agentTemplate(stages, routing, BRIEF_AGENT_KEY)),
    await loadOrganisationContext(ai.contextFile),
  );
  /** @type {ReadonlyMap<string, StageAgent>} */
  const agents = new Map([[brief.key, brief]]);
  assertStagesRunnable(stages, { agents, providers, models });
  /** @type {AgentRuntimeDeps} */
  const runtime = {
    store: createAgentRunStore({
      pool,
      stages,
      contentStore,
      publicBaseUrl: config.auth.publicBaseUrl,
    }),
    stages,
    agents,
    providers,
    tools,
    allowExternal,
    logger,
  };
  logger.info(
    {
      allowExternalModel: allowExternal,
      routes: Object.fromEntries(
        draftingStages(stages).map((stage) => {
          const { provider, model } = providers.resolve(stage.key);
          return [stage.key, `${provider.id}/${model}`];
        }),
      ),
    },
    'agent runtime ready',
  );
  return {
    runtime,
    handler: createAgentRunHandler(runtime, logger),
    externalModelActive: allowExternal,
  };
}
