// @ts-check
import { describe, expect, it } from 'vitest';
import { assertSameOrigin } from '../../src/auth/index.js';
import { CrossSiteRequestError, UnsupportedMediaTypeError } from '../../src/errors/index.js';

const OPTIONS = { publicOrigin: 'https://dev.example.com', allowNonBrowser: false };
const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };

/**
 * Check a request.
 * @param {string} method Method.
 * @param {Record<string, string>} headers Headers.
 * @param {{ publicOrigin: string, allowNonBrowser: boolean }} [options] Options.
 * @returns {void}
 */
function check(method, headers, options = OPTIONS) {
  assertSameOrigin({ method, headers }, options);
}

describe('assertSameOrigin', () => {
  it('lets safe methods through from anywhere', () => {
    expect(() => check('GET', { 'sec-fetch-site': 'cross-site' })).not.toThrow();
  });

  it('accepts a same-origin JSON POST', () => {
    expect(() => check('POST', { 'sec-fetch-site': 'same-origin', ...JSON_TYPE })).not.toThrow();
  });

  it.each(['cross-site', 'same-site', 'none'])('refuses Sec-Fetch-Site %s', (site) => {
    expect(() => check('POST', { 'sec-fetch-site': site, ...JSON_TYPE })).toThrow(
      CrossSiteRequestError,
    );
  });

  it('falls back to Origin when Sec-Fetch-Site is missing', () => {
    expect(() => check('POST', { origin: 'https://dev.example.com', ...JSON_TYPE })).not.toThrow();
  });

  it('refuses another origin', () => {
    expect(() => check('DELETE', { origin: 'https://evil.example', ...JSON_TYPE })).toThrow(
      CrossSiteRequestError,
    );
  });

  it('refuses Origin null', () => {
    expect(() => check('POST', { origin: 'null', ...JSON_TYPE })).toThrow(CrossSiteRequestError);
  });

  it('refuses a request that says nowhere it comes from, unless non-browser calls are allowed', () => {
    expect(() => check('POST', JSON_TYPE)).toThrow(CrossSiteRequestError);
    expect(() => check('POST', JSON_TYPE, { ...OPTIONS, allowNonBrowser: true })).not.toThrow();
  });

  it.each(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'])(
    'refuses a %s body, which a form on another site could send',
    (type) => {
      expect(() =>
        check('POST', { 'sec-fetch-site': 'same-origin', 'content-type': type }),
      ).toThrow(UnsupportedMediaTypeError);
    },
  );

  it('accepts a same-origin POST with no body', () => {
    expect(() => check('POST', { 'sec-fetch-site': 'same-origin' })).not.toThrow();
  });
});
