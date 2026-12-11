// @ts-check
// The real SDK client runs with an injected fetch that answers locally: the SDK raises its own
// error classes, and no request leaves the process.
import { describe, expect, it } from 'vitest';
import { parseModels } from '../../../src/ai/index.js';
import { createAnthropicProvider } from '../../../src/ai-adapters/anthropic/index.js';
import { ProviderError } from '../../../src/errors/index.js';
import { createFakeClient } from './fake-client.js';

const MODELS = parseModels(
  'anthropic:\n  m: { inputUsdPerMTok: 1, outputUsdPerMTok: 1, maxContextTokens: 10 }',
);
/** A fake key and a fake secret that must never appear in an error message. */
const API_KEY = 'test-key-placeholder';
const SECRET = 'sk-test-secret-placeholder';
const SHORT_TIMEOUT_MS = 20;

/** @type {import('../../../src/ai/index.js').CompletionRequest} */
const REQUEST = {
  model: 'm',
  messages: [{ role: 'user', content: 'hi' }],
  maxTokens: 10,
  metadata: { initiativeId: 'i', stageKey: 's', agentRunId: 'r' },
};

/**
 * Call a provider backed by the real SDK client and the given fetch, returning what it threw.
 * @param {(url: string | URL | Request, init?: RequestInit) => Promise<Response>} fetch Fake fetch.
 * @returns {Promise<unknown>} What the provider threw.
 */
async function failWithFetch(fetch) {
  const provider = createAnthropicProvider({
    models: MODELS,
    apiKey: API_KEY,
    timeoutMs: SHORT_TIMEOUT_MS,
    maxRetries: 0,
    fetch,
  });
  return provider.complete(REQUEST).then(
    () => {
      throw new Error('expected the call to fail');
    },
    (error) => error,
  );
}

/**
 * A fetch that answers with an API error body carrying a secret in its message.
 * @param {number} status HTTP status.
 * @returns {() => Promise<Response>} Fake fetch.
 */
function respondWith(status) {
  return async () =>
    new Response(
      JSON.stringify({ type: 'error', error: { type: 'some_error', message: `bad ${SECRET}` } }),
      { status, headers: { 'content-type': 'application/json' } },
    );
}

describe('error mapping', () => {
  it.each([
    [408, 'timeout', true],
    [429, 'rate_limited', true],
    [529, 'overloaded', true],
    [500, 'server_error', true],
    [503, 'server_error', true],
    [400, 'bad_request', false],
    [413, 'bad_request', false],
    [401, 'auth', false],
    [403, 'auth', false],
    [404, 'not_found', false],
  ])('maps HTTP %i to %s (retryable: %s)', async (status, reason, retryable) => {
    const error = await failWithFetch(respondWith(status));

    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ reason, retryable });
    expect(/** @type {Error} */ (error).message).toContain(`HTTP ${status}`);
  });

  it('maps a request that times out to timeout, retryable', async () => {
    const neverAnswers = (/** @type {unknown} */ _url, /** @type {RequestInit} */ init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });

    expect(await failWithFetch(/** @type {never} */ (neverAnswers))).toMatchObject({
      reason: 'timeout',
      retryable: true,
    });
  });

  it('maps a connection failure to connection, retryable, without an HTTP status', async () => {
    const error = await failWithFetch(async () => {
      throw new TypeError('fetch failed');
    });

    expect(error).toMatchObject({ reason: 'connection', retryable: true });
    expect(/** @type {Error} */ (error).message).not.toContain('HTTP');
  });

  it('keeps the vendor message and the key out of the error message', async () => {
    const error = /** @type {ProviderError} */ (await failWithFetch(respondWith(400)));

    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(API_KEY);
    expect(error.cause).toBeInstanceOf(Error);
  });

  it('rethrows anything that is not an SDK API error unchanged', async () => {
    const bug = new TypeError('a bug');
    const client = createFakeClient(() => {
      throw bug;
    });
    const provider = createAnthropicProvider({ models: MODELS, client });

    await expect(provider.complete(REQUEST)).rejects.toBe(bug);
  });
});
