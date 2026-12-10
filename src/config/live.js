// @ts-check
import { z } from 'zod';
import { ConfigError } from '../errors/index.js';

const liveSchema = z.object({
  ANTHROPIC_API_KEY: z.string().min(1),
  BRIEF_MODEL: z.string().min(1),
});

/**
 * @typedef {object} LiveModelSettings
 * @property {string} apiKey Anthropic API key; never log it.
 * @property {string} model Model to call.
 */

/**
 * Read the settings for the tagged live tests (`npm run test:live`), which call the real API with
 * the owner's key. Kept apart from `loadConfig` because those tests need no database or server.
 * @param {Record<string, string | undefined>} [source] Environment (defaults to process.env).
 * @returns {LiveModelSettings} Key and model.
 * @throws {ConfigError} When either is missing; names the variables, never their values.
 */
export function loadLiveModelSettings(source = process.env) {
  const result = liveSchema.safeParse(source);
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new ConfigError(`Live model tests need ${names}`, { cause: result.error });
  }
  return { apiKey: result.data.ANTHROPIC_API_KEY, model: result.data.BRIEF_MODEL };
}
