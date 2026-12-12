// @ts-check
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { browser } from '../src/api.js';
import { EMPTY_INBOX, fakeApi, OWNER, renderApp } from './render.jsx';

const SIGNED_OUT = { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'No' } } };

describe('signing in', () => {
  it('offers the provider sign-in, coming back to the page asked for', async () => {
    fakeApi({
      'GET /me': SIGNED_OUT,
      'GET /auth/methods': { body: { provider: true, devSignIn: false } },
    });
    renderApp('/initiatives');

    const link = await screen.findByRole('link', { name: 'Sign in' });

    expect(link.getAttribute('href')).toBe('/auth/login?returnTo=%2Fapp%2Finitiatives');
    expect(screen.queryByRole('heading', { name: /Dev sign-in/ })).toBeNull();
  });

  it.each([
    ['failed', 'Sign-in did not work. Please try again.'],
    ['expired', 'Sign-in took too long and expired. Please try again.'],
  ])('explains a sign-in that %s', async (code, message) => {
    fakeApi({
      'GET /me': SIGNED_OUT,
      'GET /auth/methods': { body: { provider: true, devSignIn: false } },
    });
    renderApp(`/?signInError=${code}`);

    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it.each(['unknown', 'constructor'])('shows no error for the code %s', async (code) => {
    fakeApi({
      'GET /me': SIGNED_OUT,
      'GET /auth/methods': { body: { provider: true, devSignIn: false } },
    });
    renderApp(`/?signInError=${code}`);

    await screen.findByRole('link', { name: 'Sign in' });

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('signs in locally with the dev form, with the roles ticked, then shows the inbox', async () => {
    let signedIn = false;
    const calls = fakeApi({
      'GET /me': () => (signedIn ? { body: OWNER } : SIGNED_OUT),
      'GET /auth/methods': { body: { provider: false, devSignIn: true } },
      'POST /auth/dev-sign-in': () => {
        signedIn = true;
        return { body: OWNER };
      },
      'GET /me/inbox': { body: EMPTY_INBOX },
    });
    renderApp('/');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('checkbox', { name: 'contributor' }));
    await user.click(screen.getByRole('checkbox', { name: 'auditor' }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Inbox' })).toBeTruthy();
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/auth/dev-sign-in',
      body: {
        userId: 'u-owner',
        name: 'Synthetic Owner',
        email: 'owner@example.com',
        roles: ['requester', 'product-owner', 'auditor'],
      },
      headers: { 'content-type': 'application/json' },
    });
  });

  it('shows why a dev sign-in was refused', async () => {
    fakeApi({
      'GET /me': SIGNED_OUT,
      'GET /auth/methods': { body: { provider: false, devSignIn: true } },
      'POST /auth/dev-sign-in': {
        status: 400,
        body: { error: { code: 'VALIDATION_FAILED', message: 'Invalid request: email' } },
      },
    });
    renderApp('/');

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Invalid request: email');
  });
});

describe('the session gate', () => {
  it('says "no access" to someone with no role, and signs them out', async () => {
    fakeApi({
      'GET /me': { body: { ...OWNER, roles: [] } },
      'POST /auth/logout': { body: { redirectTo: 'https://idp.example.com/logout' } },
    });
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'No access' })).toBeTruthy();
    expect(screen.getByText(/owner@example.com/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(assign).toHaveBeenCalledWith('https://idp.example.com/logout');
  });

  it('leaves out the email when the provider gave none', async () => {
    fakeApi({ 'GET /me': { body: { ...OWNER, email: null, roles: [] } } });
    renderApp('/');

    expect((await screen.findByText(/You are signed in as/)).textContent).toMatch(
      /^You are signed in as Synthetic Owner, but/,
    );
  });

  it('shows an error when the session cannot be checked', async () => {
    fakeApi({ 'GET /me': { status: 503, body: {} } });
    renderApp('/');

    expect((await screen.findByRole('alert')).textContent).toBe('Request failed (503)');
  });

  it('shows the layout with who is signed in, and signs out from it', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /me/inbox': { body: EMPTY_INBOX },
      'POST /auth/logout': { body: { redirectTo: '/' } },
    });
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    renderApp('/');

    expect(await screen.findByText(/requester, contributor, product-owner/)).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(assign).toHaveBeenCalledWith('/');
  });

  it('says so for a path that matches no screen', async () => {
    fakeApi({ 'GET /me': { body: OWNER } });
    renderApp('/nowhere');

    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeTruthy();
  });
});
