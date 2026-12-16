// @ts-check
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, INITIATIVE, OWNER, renderApp } from './render.jsx';

/** A finished agent run. */
const RUN = {
  id: 'ar-1',
  stageKey: 'brief',
  attempt: 1,
  status: 'succeeded',
  provider: 'stub',
  model: 'stub-model',
  templateVersion: 'brief/v1',
  tokensIn: 10,
  tokensOut: 5,
  costUsd: 0,
  durationMs: 1000,
  errorCode: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  myRating: null,
};

/** The routes the Initiative page calls, for a product owner who may rate drafts. */
const PAGE_ROUTES = {
  'GET /me': { body: OWNER },
  'GET /me/permissions': { body: { 'draft.rate': true, 'trial.read': true } },
  'GET /initiatives/i-1': { body: { ...INITIATIVE, stageRuns: [] } },
  'GET /stages': { body: { stages: [{ key: 'brief', name: 'Brief' }] } },
  'GET /initiatives/i-1/timeline': { body: { events: [], nextBefore: null } },
  'GET /initiatives/i-1/agent-runs': {
    body: { runs: [RUN, { ...RUN, id: 'ar-0', status: 'failed', errorCode: 'PROVIDER_ERROR' }] },
  },
};

describe('rating a draft', () => {
  it('rates a finished run, with a comment, and says it saved', async () => {
    const calls = fakeApi({
      ...PAGE_ROUTES,
      'PUT /agent-runs/ar-1/rating': { body: { agentRunId: 'ar-1', rating: 'useful' } },
    });
    renderApp('/initiatives/i-1');

    const forms = await screen.findAllByRole('form', { name: 'Rate this draft' });
    expect(forms).toHaveLength(1);
    const user = userEvent.setup();
    const save = within(forms[0]).getByRole('button', { name: 'Save rating' });
    expect(save).toHaveProperty('disabled', true);
    await user.selectOptions(within(forms[0]).getByLabelText('Rating'), 'Useful starting point');
    await user.type(within(forms[0]).getByLabelText('Comment (optional)'), ' Good start. ');
    await user.click(save);

    expect(await within(forms[0]).findByText('Saved')).toBeTruthy();
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({
      path: '/agent-runs/ar-1/rating',
      body: { rating: 'useful', comment: 'Good start.' },
    });
  });

  it('shows an earlier rating, sends no empty comment, and shows a refusal', async () => {
    const calls = fakeApi({
      ...PAGE_ROUTES,
      'GET /initiatives/i-1/agent-runs': {
        body: { runs: [{ ...RUN, myRating: { rating: 'partly_useful', comment: null } }] },
      },
      'PUT /agent-runs/ar-1/rating': {
        status: 409,
        body: { error: { code: 'INVALID_TRANSITION', message: 'Only a finished draft' } },
      },
    });
    renderApp('/initiatives/i-1');

    const form = await screen.findByRole('form', { name: 'Rate this draft' });
    expect(within(form).getByLabelText('Rating')).toHaveProperty('value', 'partly_useful');
    await userEvent.setup().click(within(form).getByRole('button', { name: 'Save rating' }));

    expect(await within(form).findByText('Only a finished draft')).toBeTruthy();
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      rating: 'partly_useful',
    });
  });

  it('offers no rating to someone who may not rate', async () => {
    fakeApi({ ...PAGE_ROUTES, 'GET /me/permissions': { body: { 'draft.rate': false } } });
    renderApp('/initiatives/i-1');

    await screen.findByRole('region', { name: 'Agent runs' });

    expect(screen.queryByRole('columnheader', { name: 'Your rating' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Trial' })).toBeNull();
  });
});

describe('Trial page', () => {
  it('summarises each drafted request and how many were useful', async () => {
    fakeApi({
      ...PAGE_ROUTES,
      'GET /trial/summary': {
        body: {
          initiatives: [
            {
              id: 'i-1',
              key: 'INI-0001',
              title: 'Synthetic: renew cards',
              rating: 'useful',
              ratings: 2,
              humanEdits: 3,
              changeRounds: 1,
              msToApproval: 5_400_000,
              tokens: 2000,
              costUsd: 0.0345,
            },
            {
              id: 'i-2',
              key: 'INI-0002',
              title: 'Synthetic: book rooms',
              rating: null,
              ratings: 0,
              humanEdits: 0,
              changeRounds: 0,
              msToApproval: null,
              tokens: 100,
              costUsd: 0,
            },
          ],
          totals: { initiatives: 2, rated: 1, useful: 1 },
        },
      },
    });
    renderApp('/trial');

    await screen.findByRole('heading', { name: 'Trial' });

    expect(
      screen.getByText('1 of 1 rated requests were a useful starting point (2 drafted in all).'),
    ).toBeTruthy();
    const rows = screen.getAllByRole('row').slice(1);
    expect(
      within(rows[0])
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      'INI-0001 Synthetic: renew cards',
      'Useful starting point',
      '3',
      '1',
      '1.5 h',
      '2000',
      'US$ 0.0345',
    ]);
    expect(within(rows[1]).getByText('not rated')).toBeTruthy();
    expect(within(rows[1]).getByText('not approved')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trial' })).toBeTruthy();
  });

  it('says when nothing has been drafted yet', async () => {
    fakeApi({
      ...PAGE_ROUTES,
      'GET /trial/summary': {
        body: { initiatives: [], totals: { initiatives: 0, rated: 0, useful: 0 } },
      },
    });
    renderApp('/trial');

    expect(await screen.findByText('No drafts yet.')).toBeTruthy();
  });
});
