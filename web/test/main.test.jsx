// @ts-check
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeApi, OWNER } from './render.jsx';

describe('main', () => {
  it('mounts the app in #root under /app', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /me/inbox': { body: { gates: [], questions: [], pausedSteps: [] } },
    });
    globalThis.history.pushState({}, '', '/app/');
    document.body.innerHTML = '<div id="root"></div>';
    vi.resetModules();

    await import('../src/main.jsx');

    expect(await screen.findByRole('heading', { name: 'Inbox' })).toBeTruthy();
  });

  it('does nothing on a page without #root', async () => {
    document.body.innerHTML = '';
    vi.resetModules();

    await expect(import('../src/main.jsx')).resolves.toBeDefined();
    expect(document.body.innerHTML).toBe('');
  });
});
