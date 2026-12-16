// @ts-check
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BRIEF_RUN, fakeApi, INITIATIVE, OWNER, renderApp } from './render.jsx';

const V1 = {
  id: 'v-1',
  artifactId: 'a-1',
  number: 1,
  contentHash: '1'.repeat(64),
  format: 'markdown',
  createdByType: 'agent',
  createdById: 'product-brief-agent',
  createdByName: null,
  sourceVersionIds: [],
  createdAt: '2026-12-01T10:00:00.000Z',
};
const V2 = {
  ...V1,
  id: 'v-2',
  number: 2,
  contentHash: '2'.repeat(64),
  createdByType: 'user',
  createdById: 'u-owner',
  createdByName: 'Synthetic Owner',
  sourceVersionIds: ['v-1'],
};
const HISTORY = {
  artifactId: 'a-1',
  type: 'nfrs',
  title: 'NFRs',
  initiativeId: 'i-1',
  canEdit: true,
  reopensReview: false,
  versions: [V1, V2],
};
const CONTENT = '# NFRs\n\n- **Fast**\n\n<script>alert(1)</script><b>raw</b>\n';

describe('Initiative page', () => {
  it('shows the step, the agent, each output’s latest version, and packages with their gates', async () => {
    fakeApi({ 'GET /me': { body: OWNER }, 'GET /initiatives/i-1': { body: INITIATIVE } });
    renderApp('/initiatives/i-1');

    const run = within(await screen.findByRole('region', { name: 'brief attempt 1' }));

    expect(run.getByText('Step: epic-approval (waiting)')).toBeTruthy();
    expect(run.getByText(/Agent draft ready/).textContent).toBe(
      'Agent draft ready — stub-model, 150 tokens, US$ 0.0012',
    );
    expect(run.getByRole('link', { name: 'version 2' }).getAttribute('href')).toBe(
      '/app/versions/v-2',
    );
    expect(run.getByText('no version yet')).toBeTruthy();
    expect(run.getByText(/^Package/, { selector: 'li' }).textContent).toBe(
      'Package abababababab: submitted · gate for product-owner: open',
    );
  });

  it.each([
    ['queued', null, 'Agent queued…'],
    ['running', null, 'Agent drafting…'],
    ['paused', 'PROVIDER_TIMEOUT', 'Paused — the agent failed; it needs a re-run'],
    ['superseded', null, 'Agent draft discarded (the stage moved on)'],
    ['failed', 'PROVIDER_TIMEOUT', 'Agent run failed'],
    ['mystery', null, 'mystery'],
  ])('describes an agent that is %s', async (status, errorCode, text) => {
    const latestRun =
      errorCode === null ? null : { ...BRIEF_RUN.agent.latestRun, status: 'failed', errorCode };
    const run = { ...BRIEF_RUN, agent: { status, latestRun }, packages: [], steps: [] };
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /initiatives/i-1': { body: { ...INITIATIVE, stageRuns: [run] } },
    });
    renderApp('/initiatives/i-1');

    const line = await screen.findByText(text, { exact: false });

    expect(line.textContent?.startsWith(text)).toBe(true);
    expect(line.textContent?.includes('PROVIDER_TIMEOUT')).toBe(errorCode !== null);
    expect(screen.getByText('Step: none under way')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Review packages' })).toBeNull();
  });

  it('says nothing about the agent when it was never asked', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /initiatives/i-1': {
        body: { ...INITIATIVE, stageRuns: [{ ...BRIEF_RUN, agent: null }] },
      },
    });
    renderApp('/initiatives/i-1');

    await screen.findByRole('region', { name: 'brief attempt 1' });

    expect(screen.queryByText(/Agent/)).toBeNull();
  });
});

describe('version page', () => {
  it('renders Markdown without raw HTML, names the author, and lists the history', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: CONTENT } },
      'GET /artifacts/a-1/versions': { body: HISTORY },
    });
    renderApp('/versions/v-2');

    expect(await screen.findByRole('heading', { name: 'NFRs — version 2' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'NFRs', level: 1 })).toBeTruthy();
    expect(screen.getByText('Fast').tagName).toBe('STRONG');
    expect(document.querySelector('.content script')).toBeNull();
    expect(document.querySelector('.content b')).toBeNull();
    expect(screen.getByText(/by Synthetic Owner,/, { selector: 'p' })).toBeTruthy();
    const history = within(
      /** @type {HTMLElement} */ (screen.getByRole('heading', { name: 'History' }).parentElement),
    );
    expect(history.getByRole('link', { name: 'Version 1' }).getAttribute('href')).toBe(
      '/app/versions/v-1',
    );
    expect(history.getByText(/drafted by agent/, { selector: 'li' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the Initiative' }).getAttribute('href')).toBe(
      '/app/initiatives/i-1',
    );
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
      '/app/versions/v-2/edit',
    );
  });

  it('offers no Edit link to people who may not save a version', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: CONTENT } },
      'GET /artifacts/a-1/versions': { body: { ...HISTORY, canEdit: false } },
    });
    renderApp('/versions/v-2');

    await screen.findByRole('link', { name: 'Back to the Initiative' });

    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
  });

  it('shows text as it is, and an author with no name by ID', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-1': {
        body: {
          ...V1,
          format: 'text',
          createdByType: 'user',
          createdById: 'u-dev',
          content: '<b>not bold</b>',
        },
      },
      'GET /artifacts/a-1/versions': { body: { ...HISTORY, versions: [V1] } },
    });
    renderApp('/versions/v-1');

    expect((await screen.findByText('<b>not bold</b>')).tagName).toBe('PRE');
    expect(screen.getByText(/^by u-dev,/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
  });

  it('compares the version with the one before it by default', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: 'b' } },
      'GET /artifacts/a-1/versions': { body: HISTORY },
      'GET /versions/v-1/diff/v-2': {
        body: {
          artifactId: 'a-1',
          from: { id: 'v-1', number: 1 },
          to: { id: 'v-2', number: 2 },
          parts: [
            { change: 'same', text: '# NFRs\n' },
            { change: 'removed', text: 'Fast.\n' },
            { change: 'added', text: 'Quick.\n' },
          ],
        },
      },
    });
    const { router } = renderApp('/versions/v-2');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Compare' }));

    expect(
      await screen.findByRole('heading', { name: 'Version 1 compared with version 2' }),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/versions/v-1/compare/v-2');
    expect(screen.getByText('Fast.').tagName).toBe('DEL');
    expect(screen.getByText('Quick.').tagName).toBe('INS');
    expect(screen.getByText('# NFRs').tagName).toBe('SPAN');
  });

  it('cannot compare a version with itself', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-1': { body: { ...V1, content: 'a' } },
      'GET /artifacts/a-1/versions': { body: HISTORY },
    });
    renderApp('/versions/v-1');
    const user = userEvent.setup();

    const compare = /** @type {HTMLButtonElement} */ (
      await screen.findByRole('button', { name: 'Compare' })
    );
    expect(compare.disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText('with'), 'v-2');
    expect(compare.disabled).toBe(false);
    await user.selectOptions(screen.getByLabelText('Compare'), 'v-2');
    expect(compare.disabled).toBe(true);
  });

  it('shows the version while its history fails to load', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: 'b' } },
      'GET /artifacts/a-1/versions': { status: 500, body: {} },
    });
    renderApp('/versions/v-2');

    expect(await screen.findByRole('heading', { name: 'Version — version 2' })).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toBe('Request failed (500)');
  });

  it('shows why a version cannot be read', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/nope': {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Version not found' } },
      },
    });
    renderApp('/versions/nope');

    expect((await screen.findByRole('alert')).textContent).toBe('Version not found');
  });

  it('shows why a comparison was refused', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-1/diff/v-9': {
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Only two versions of the same artifact can be compared',
          },
        },
      },
    });
    renderApp('/versions/v-1/compare/v-9');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Only two versions of the same artifact can be compared',
    );
  });
});

describe('editing an approved artifact', () => {
  const APPROVED = { ...HISTORY, reopensReview: true };

  it('offers Edit with a warning that saving reopens review', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: '# NFRs' } },
      'GET /artifacts/a-1/versions': { body: APPROVED },
    });
    renderApp('/versions/v-2');

    expect(await screen.findByRole('link', { name: 'Edit' })).toBeTruthy();
    expect(
      screen.getByText('This stage is approved. Saving reopens review of this stage.'),
    ).toBeTruthy();
  });

  it('repeats the warning in the editor', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: '# NFRs' } },
      'GET /artifacts/a-1/versions': { body: APPROVED },
    });
    renderApp('/versions/v-2/edit');

    expect(await screen.findByText('Saving reopens review of this stage.')).toBeTruthy();
  });

  it('gives no warning on an artifact of an active stage', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: '# NFRs' } },
      'GET /artifacts/a-1/versions': { body: HISTORY },
    });
    renderApp('/versions/v-2');

    await screen.findByRole('link', { name: 'Edit' });
    expect(screen.queryByText(/reopens review/)).toBeNull();
  });
});

describe('editing', () => {
  it('saves the edit as a new version derived from the one edited, after a preview', async () => {
    const calls = fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: '# NFRs' } },
      'POST /artifacts/a-1/versions': { status: 201, body: { ...V2, id: 'v-3', number: 3 } },
      'GET /versions/v-3': { body: { ...V2, id: 'v-3', number: 3, content: '# NFRs\n\nMore.' } },
      'GET /artifacts/a-1/versions': { body: HISTORY },
    });
    const { router } = renderApp('/versions/v-2/edit');
    const user = userEvent.setup();

    const editor = await screen.findByLabelText('Content (markdown)');
    const save = /** @type {HTMLButtonElement} */ (
      screen.getByRole('button', { name: 'Save as new version' })
    );
    expect(save.disabled).toBe(true);
    await user.type(editor, '\n\nMore.');
    await user.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(within(screen.getByRole('region', { name: 'Preview' })).getByText('More.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide preview' }));
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    await user.click(save);

    expect(await screen.findByRole('heading', { name: 'NFRs — version 3' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/versions/v-3');
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      content: '# NFRs\n\nMore.',
      format: 'markdown',
      sourceVersionIds: ['v-2'],
    });
  });

  it('cannot save empty content, and shows why the server refused a save', async () => {
    fakeApi({
      'GET /me': { body: OWNER },
      'GET /versions/v-2': { body: { ...V2, content: 'x' } },
      'POST /artifacts/a-1/versions': {
        status: 409,
        body: { error: { code: 'INVALID_TRANSITION', message: 'The stage run is not active' } },
      },
    });
    renderApp('/versions/v-2/edit');
    const user = userEvent.setup();

    const editor = await screen.findByLabelText('Content (markdown)');
    const save = /** @type {HTMLButtonElement} */ (
      screen.getByRole('button', { name: 'Save as new version' })
    );
    await user.clear(editor);
    expect(save.disabled).toBe(true);
    await user.type(editor, 'y');
    await user.click(save);

    expect((await screen.findByRole('alert')).textContent).toBe('The stage run is not active');
    expect(save.disabled).toBe(false);
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
      '/app/versions/v-2',
    );
  });

  it('shows why the version to edit cannot be read', async () => {
    fakeApi({ 'GET /me': { body: OWNER }, 'GET /versions/v-2': { status: 404, body: {} } });
    renderApp('/versions/v-2/edit');

    expect((await screen.findByRole('alert')).textContent).toBe('Request failed (404)');
  });
});
