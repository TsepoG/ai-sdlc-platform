// @ts-check

/** A refused or failed API call, with the server's error code. */
export class ApiError extends Error {
  /**
   * @param {number} status HTTP status.
   * @param {string} code The server's error code, e.g. `STALE_PACKAGE`.
   * @param {string} message The server's message, safe to show.
   */
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Call the platform API on this origin. The session cookie goes with every call; the browser
 * never holds a token. A body is always sent as JSON (the server refuses anything else).
 * @param {string} path Path, e.g. `/me`.
 * @param {{ method?: 'GET' | 'POST' | 'PUT', body?: unknown }} [options] Method and JSON body.
 * @returns {Promise<unknown>} The JSON answer (shape per route; see types.js).
 * @throws {ApiError} When the server refuses or fails.
 */
export async function api(path, { method = 'GET', body } = {}) {
  /** @type {RequestInit} */
  const init = { method, credentials: 'same-origin', headers: { accept: 'application/json' } };
  if (body !== undefined) {
    init.headers = { ...init.headers, 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error ?? {};
    throw new ApiError(
      response.status,
      error.code ?? 'UNKNOWN',
      error.message ?? `Request failed (${response.status})`,
    );
  }
  return data;
}

/** Leaving the app for another page (a seam the tests replace: jsdom cannot navigate). */
export const browser = {
  /**
   * Load another page.
   * @param {string} url Where to go.
   * @returns {void}
   */
  assign: (url) => globalThis.location.assign(url),
};

/**
 * End the session, then go where the server says (the provider's sign-out, or home).
 * @returns {Promise<void>} Resolves once the browser is on its way.
 * @throws {ApiError} When the server refuses.
 */
export async function signOut() {
  const { redirectTo } = /** @type {{ redirectTo: string }} */ (
    await api('/auth/logout', { method: 'POST' })
  );
  browser.assign(redirectTo);
}
