// @ts-check
import { APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk';
import { ProviderError } from '../../errors/index.js';

/** @import { PROVIDER_FAILURES } from '../../errors/index.js' */
/** @typedef {typeof PROVIDER_FAILURES[number]} ProviderFailure */

const HTTP_REQUEST_TIMEOUT = 408;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_OVERLOADED = 529;
const HTTP_SERVER_ERROR = 500;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

/** @type {ReadonlyMap<number, { reason: ProviderFailure, retryable: boolean }>} */
const BY_STATUS = new Map([
  [HTTP_REQUEST_TIMEOUT, { reason: 'timeout', retryable: true }],
  [HTTP_TOO_MANY_REQUESTS, { reason: 'rate_limited', retryable: true }],
  [HTTP_OVERLOADED, { reason: 'overloaded', retryable: true }],
  [HTTP_UNAUTHORIZED, { reason: 'auth', retryable: false }],
  [HTTP_FORBIDDEN, { reason: 'auth', retryable: false }],
  [HTTP_NOT_FOUND, { reason: 'not_found', retryable: false }],
]);

/**
 * Classify an SDK error by what a retry can do about it.
 * @param {APIError} error SDK error.
 * @returns {{ reason: ProviderFailure, retryable: boolean }} Reason and whether to retry.
 */
function classify(error) {
  if (error instanceof APIConnectionTimeoutError) {
    return { reason: 'timeout', retryable: true };
  }
  // Connection failures (and any other error without an HTTP status) never reached the API.
  if (error.status === undefined) {
    return { reason: 'connection', retryable: true };
  }
  const known = BY_STATUS.get(error.status);
  if (known !== undefined) {
    return known;
  }
  if (error.status >= HTTP_SERVER_ERROR) {
    return { reason: 'server_error', retryable: true };
  }
  return { reason: 'bad_request', retryable: false };
}

/**
 * Turn an SDK error into a ProviderError. The message names only the reason and status: the
 * vendor's own message can echo request content, so it stays on `cause`, which is never audited.
 * Anything that is not an SDK API error is a bug and is rethrown as it is.
 * @param {unknown} error What the SDK call threw.
 * @returns {never} Always throws.
 * @throws {ProviderError} For an SDK API error.
 * @throws {unknown} Any other error, unchanged.
 */
export function throwProviderError(error) {
  if (!(error instanceof APIError)) {
    throw error;
  }
  const { reason, retryable } = classify(error);
  const status = error.status === undefined ? '' : ` (HTTP ${error.status})`;
  throw new ProviderError(`Anthropic API call failed: ${reason}${status}`, {
    reason,
    retryable,
    cause: error,
  });
}
