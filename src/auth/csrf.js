// @ts-check
import { CrossSiteRequestError, UnsupportedMediaTypeError } from '../errors/index.js';

/** Methods that never change state, so they need no cross-site check. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const JSON_CONTENT_TYPE = /^application\/json\s*(?:;|$)/i;

/**
 * @typedef {object} CsrfRequest
 * @property {string} method HTTP method.
 * @property {Record<string, string | string[] | undefined>} headers Request headers.
 */

/**
 * Refuse a state-changing request that may come from another site. Browsers send
 * `Sec-Fetch-Site` (it must be `same-origin`) or at least `Origin` (it must be the platform's
 * own). A request with neither is not from a browser page; it passes only when the caller allows
 * it (local and test `dev-headers` curl calls). A body must be JSON: a page on another site can't
 * send JSON without a CORS preflight, which this service never grants.
 * @param {CsrfRequest} request Request method and headers.
 * @param {{ publicOrigin: string, allowNonBrowser: boolean }} options The platform's origin, and
 *   whether requests with neither header may pass.
 * @returns {void}
 * @throws {CrossSiteRequestError} When the request may come from another site.
 * @throws {UnsupportedMediaTypeError} When the body is not JSON.
 */
export function assertSameOrigin({ method, headers }, { publicOrigin, allowNonBrowser }) {
  if (SAFE_METHODS.has(method.toUpperCase())) {
    return;
  }
  const fetchSite = headers['sec-fetch-site'];
  const origin = headers.origin;
  if (fetchSite !== undefined) {
    if (fetchSite !== 'same-origin') {
      throw new CrossSiteRequestError('Cross-site requests are refused');
    }
  } else if (origin !== undefined) {
    if (origin !== publicOrigin) {
      throw new CrossSiteRequestError('Requests from another origin are refused');
    }
  } else if (!allowNonBrowser) {
    throw new CrossSiteRequestError('A state-changing request must say where it comes from');
  }
  const contentType = headers['content-type'];
  if (contentType !== undefined && !JSON_CONTENT_TYPE.test(String(contentType))) {
    throw new UnsupportedMediaTypeError('Send the request body as application/json');
  }
}
