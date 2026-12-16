// @ts-check
import { requireMember } from '../identity.js';

/**
 * @typedef {object} PlatformInfo
 * @property {'synthetic' | 'live'} dataClass What data the environment may hold (ADR 0009).
 * @property {boolean} externalModel Whether drafts really go to an external model.
 * @property {boolean} dataConfirmationRequired Whether a new request needs the "no client,
 *   company or personal data" confirmation.
 */

/**
 * Register `GET /platform-info`: what the web app needs to warn people about data, for a signed-in
 * member. It never carries a secret or a setting beyond these three.
 * @param {import('fastify').FastifyInstance} app Fastify instance to register on.
 * @param {{ info: PlatformInfo, identify: import('../identity.js').Identify }} options The facts,
 *   fixed at startup, and the caller resolver.
 * @returns {Promise<void>} Resolves when registered.
 */
export async function platformInfoRoutes(app, { info, identify }) {
  const body = Object.freeze({ ...info });
  app.get('/platform-info', async (request) => {
    await requireMember(identify, request);
    return body;
  });
}
