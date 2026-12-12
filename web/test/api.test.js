// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, browser } from '../src/api.js';

describe('api', () => {
  it('sends no body or content type on a GET, and the cookie on every call', async () => {
    const fetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    expect(await api('/me')).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith('/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
  });

  it('turns a refusal into an ApiError with the server’s code and message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('{"error":{"code":"STALE_PACKAGE","message":"Changed"}}', { status: 409 }),
      ),
    );

    const error = await api('/x', { method: 'POST', body: {} }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'STALE_PACKAGE', message: 'Changed' });
  });

  it('copes with an error that is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad gateway', { status: 502 })),
    );

    await expect(api('/x')).rejects.toMatchObject({
      status: 502,
      code: 'UNKNOWN',
      message: 'Request failed (502)',
    });
  });
});

describe('browser', () => {
  it('loads another page through location', () => {
    browser.assign('#signed-out');

    expect(globalThis.location.hash).toBe('#signed-out');
  });
});
