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

/** A Brief stage run with one drafted output, one waiting for a draft, and a package at its gate. */
export const BRIEF_RUN = {
  id: 'r-1',
  stageKey: 'brief',
  attempt: 1,
  state: 'active',
  steps: [
    { id: 's-1', stepKey: 'draft-brief', stepType: 'work', cycle: 1, state: 'done' },
    { id: 's-2', stepKey: 'epic-approval', stepType: 'gate', cycle: 1, state: 'waiting' },
  ],
  gates: [
    { id: 'g-1', packageId: 'p-1', approverRole: 'product-owner', state: 'open', dueAt: null },
  ],
  artifacts: [
    {
      id: 'a-0',
      type: 'request',
      title: 'Request',
      isOutput: false,
      latestVersionId: 'v-0',
      latestNumber: 1,
    },
    {
      id: 'a-1',
      type: 'nfrs',
      title: 'NFRs',
      isOutput: true,
      latestVersionId: 'v-2',
      latestNumber: 2,
    },
    {
      id: 'a-2',
      type: 'epics',
      title: 'Epics',
      isOutput: true,
      latestVersionId: null,
      latestNumber: null,
    },
  ],
  questions: [],
  allowed: {
    'version.save': true,
    'package.submit': true,
    'agent.rerun': true,
    'question.answer': true,
  },
  packages: [{ id: 'p-1', packageHash: 'ab'.repeat(32), status: 'submitted', versionIds: ['v-2'] }],
  agent: {
    status: 'succeeded',
    latestRun: {
      status: 'succeeded',
      provider: 'stub',
      model: 'stub-model',
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.0012,
      errorCode: null,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  },
};

/** An Initiative at its Brief gate. */
export const INITIATIVE = {
  id: 'i-1',
  key: 'INI-0001',
  title: 'Synthetic',
  status: 'active',
  currentStageKey: 'brief',
  requesterId: 'u-owner',
  flags: {},
  stageRuns: [BRIEF_RUN],
};
