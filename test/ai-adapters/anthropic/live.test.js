// @ts-check
// Calls the real Anthropic API. Runs only with `npm run test:live` and the owner's key in
// ANTHROPIC_API_KEY (BRIEF_MODEL names the model); every other script excludes the `live` tag.
// Synthetic prompt only; costs well under a cent.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseModels } from '../../../src/ai/index.js';
import { createAnthropicProvider } from '../../../src/ai-adapters/anthropic/index.js';
import { loadLiveModelSettings } from '../../../src/config/index.js';

const LIVE_TIMEOUT_MS = 120_000;
const MODEL_TIMEOUT_MS = 60_000;
const MAX_RETRIES = 2;

describe('Anthropic API (live)', { tags: ['live'], timeout: LIVE_TIMEOUT_MS }, () => {
  it('completes a real structured-output call with tokens and cost', async () => {
    const { apiKey, model } = loadLiveModelSettings();
    const models = parseModels(
      await readFile(join(import.meta.dirname, '../../../config/models.yaml'), 'utf8'),
    );
    const provider = createAnthropicProvider({
      models,
      apiKey,
      timeoutMs: MODEL_TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    });

    const result = await provider.complete({
      model,
      system: 'You are a test fixture. Reply only with the requested JSON.',
      messages: [{ role: 'user', content: 'Give a one-word greeting.' }],
      outputSchema: {
        type: 'object',
        properties: { greeting: { type: 'string' } },
        required: ['greeting'],
        additionalProperties: false,
      },
      maxTokens: 2000,
      metadata: { initiativeId: 'live-test', stageKey: 'brief', agentRunId: 'live-test' },
    });

    expect(result.stopReason).toBe('end');
    expect(result.content[0]).toMatchObject({
      type: 'json',
      value: { greeting: expect.any(String) },
    });
    expect(result.usage.inputTokens).toBeGreaterThan(0);
    expect(result.usage.costUsd).toBeGreaterThan(0);
  });
});
