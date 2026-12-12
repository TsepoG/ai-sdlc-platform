// @ts-check
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { BASENAME, routes } from '../src/routes.jsx';

/**
 * @typedef {{ status?: number, body?: unknown }} FakeResponse
 * @typedef {Record<string, FakeResponse | ((body: unknown) => FakeResponse)>} Routes
 *   Answers by `METHOD path`, e.g. `GET /me`; a function sees the JSON body sent.
 */

/** A signed-in person with every working role. */
export const OWNER = {
  id: 'u-owner',
  name: 'Synthetic Owner',
  email: 'owner@example.com',
  roles: ['requester', 'contributor', 'product-owner'],
};

/** An empty inbox. */
export const EMPTY_INBOX = { gates: [], questions: [], pausedSteps: [] };

/**
 * Replace fetch with answers by method and path. An unexpected call answers 500, so a test sees
 * it. Returns the calls made, with their JSON bodies.
 * @param {Routes} answers Answers.
 * @returns {{ method: string, path: string, body: unknown, headers: Record<string, string> }[]}
 *   Calls so far.
 */
export function fakeApi(answers) {
  /** @type {{ method: string, path: string, body: unknown, headers: Record<string, string> }[]} */
  const calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (/** @type {string} */ path, /** @type {RequestInit} */ init) => {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({
        method,
        path,
        body,
        headers: /** @type {Record<string, string>} */ (init.headers),
      });
      const answer = answers[`${method} ${path}`];
      const { status = 200, body: payload = {} } =
        typeof answer === 'function'
          ? answer(body)
          : (answer ?? { status: 500, body: { error: { code: 'UNEXPECTED', message: path } } });
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return calls;
}

/**
 * Render the app at a path inside it (e.g. `/initiatives`), as the browser would under /app.
 * @param {string} path Path after `/app`.
 * @returns {{ router: ReturnType<typeof createMemoryRouter> }} The router, to check where it went.
 */
export function renderApp(path) {
  const router = createMemoryRouter(routes, {
    basename: BASENAME,
    initialEntries: [`${BASENAME}${path}`],
  });
  render(<RouterProvider router={router} />);
  return { router };
}
