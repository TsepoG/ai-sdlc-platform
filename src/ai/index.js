// @ts-check
export { createProviderRegistry, parseRouting } from './routing.js';
export { questionKey } from './question-key.js';
export { findModel, parseModels } from './models.js';
export {
  createStubProvider,
  placeholderFor,
  STUB_PLACEHOLDER_TEXT,
  STUB_PROVIDER_ID,
} from './stub-provider.js';
/** @typedef {import('./contracts.js').ModelProvider} ModelProvider */
/** @typedef {import('./contracts.js').CompletionRequest} CompletionRequest */
/** @typedef {import('./contracts.js').CompletionResult} CompletionResult */
/** @typedef {import('./contracts.js').ContentBlock} ContentBlock */
/** @typedef {import('./contracts.js').Message} Message */
/** @typedef {import('./contracts.js').MessageBlock} MessageBlock */
/** @typedef {import('./contracts.js').ToolResultBlock} ToolResultBlock */
/** @typedef {import('./contracts.js').ToolSpec} ToolSpec */
/** @typedef {import('./contracts.js').Usage} Usage */
/** @typedef {import('./contracts.js').ProviderCapabilities} ProviderCapabilities */
/** @typedef {import('./contracts.js').CodingAgent} CodingAgent */
/** @typedef {import('./contracts.js').CodingTask} CodingTask */
/** @typedef {import('./contracts.js').CodingResult} CodingResult */
/** @typedef {import('./contracts.js').StageAgent} StageAgent */
/** @typedef {import('./contracts.js').StageContext} StageContext */
/** @typedef {import('./contracts.js').DraftResult} DraftResult */
/** @typedef {import('./contracts.js').RubricCheck} RubricCheck */
/** @typedef {import('./contracts.js').ModelCall} ModelCall */
/** @typedef {import('./contracts.js').PreviousDraft} PreviousDraft */
/** @typedef {import('./contracts.js').AnsweredQuestion} AnsweredQuestion */
/** @typedef {import('./contracts.js').UnansweredQuestion} UnansweredQuestion */
/** @typedef {import('./contracts.js').StageInputVersion} StageInputVersion */
/** @typedef {import('./contracts.js').DraftArtifact} DraftArtifact */
/** @typedef {import('./contracts.js').DraftQuestion} DraftQuestion */
/** @typedef {import('./routing.js').Route} Route */
/** @typedef {import('./routing.js').Routing} Routing */
/** @typedef {import('./routing.js').ResolvedRoute} ResolvedRoute */
/** @typedef {import('./routing.js').ProviderRegistry} ProviderRegistry */
/** @typedef {import('./stub-provider.js').StubProvider} StubProvider */
/** @typedef {import('./stub-provider.js').StubProviderOptions} StubProviderOptions */
/** @typedef {import('./models.js').ModelInfo} ModelInfo */
/** @typedef {import('./models.js').ModelCatalogue} ModelCatalogue */
/** @typedef {import('./contracts.js').CompletionMetadata} CompletionMetadata */
