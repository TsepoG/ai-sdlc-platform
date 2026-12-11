// @ts-check
import { STUB_PROVIDER_ID } from '../ai/index.js';
import { AgentRunError } from '../errors/index.js';

/**
 * The data guard: refuse any provider but the offline stub while external model calls are off.
 * Routing already sends every stage to the stub then; this second check sits right before the
 * call, so a routing or wiring mistake can never send data out.
 * @param {string} providerId Provider about to be called.
 * @param {{ allowExternal: boolean }} settings Whether external models are allowed.
 * @returns {void}
 * @throws {AgentRunError} When the provider is external and external calls are off (not retryable).
 */
export function assertModelAllowed(providerId, { allowExternal }) {
  if (providerId !== STUB_PROVIDER_ID && !allowExternal) {
    throw new AgentRunError(
      `Provider "${providerId}" is an external model and ALLOW_EXTERNAL_MODEL is false`,
      { reason: 'external_model_not_allowed', retryable: false },
    );
  }
}
