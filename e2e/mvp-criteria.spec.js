// @ts-check
// One test per MVP acceptance criterion (core-design §12), in the browser. Criterion 7 (swapping
// the model provider is configuration only) is a server-level test:
// test/agents/provider-swap.test.js. All data is synthetic.
import { expect, test } from '@playwright/test';
import { EDITORS_BARRED_URL } from '../playwright.config.js';
import { signIn, uniqueTitle } from './helpers.js';
import {
  createRequest,
  decide,
  editHypothesis,
  HYPOTHESIS,
  output,
  submitForReview,
  waitForDraft,
} from './workflow.js';

/** One person who asks, edits and approves (separation of duties is off on the main server). */
const OWNER = {
  userId: 'e2e-owner',
  name: 'Synthetic Owner',
  roles: ['requester', 'contributor', 'product-owner'],
};

/**
 * Take a new request through create → draft → edit → submit.
 * @param {import('@playwright/test').Page} page Page.
 * @param {string} what What the request is about.
 * @returns {Promise<string>} The Initiative's path.
 */
async function draftedAndSubmitted(page, what) {
  const path = await createRequest(page, uniqueTitle(what));
  await waitForDraft(page);
  await expect(page.getByText('Ready for approval: no blocking questions are open.')).toBeVisible();
  await editHypothesis(page, 'Edited by the product owner.');
  await page.goto(path);
  await submitForReview(page);
  return path;
}

test.beforeEach(async ({ page }) => {
  await signIn(page, OWNER);
});

test('1. a request runs end to end: create, draft, edit, approve', async ({ page }) => {
  await draftedAndSubmitted(page, 'renew library cards');

  await decide(page, 'Approve');

  await expect(page.getByText('Status: awaiting_stage')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'brief — attempt 1 (approved)' })).toBeVisible();
  await expect(output(page, HYPOTHESIS)).toContainText('version 2');
});

test('2. editing an approved version creates a new version and reopens review', async ({
  page,
}) => {
  const path = await draftedAndSubmitted(page, 'book study rooms');
  await decide(page, 'Approve');
  await expect(page.getByText('Status: awaiting_stage')).toBeVisible();

  await output(page, HYPOTHESIS).getByRole('link').click();
  await expect(page.getByText('This stage is approved. Saving reopens review')).toBeVisible();
  await page.getByRole('link', { name: 'Edit' }).click();
  const content = page.getByLabel(/^Content/);
  await content.fill(`${await content.inputValue()}\nChanged after approval.\n`);
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
  await page.goto(path);

  await expect(page.getByText('Status: active')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'brief — attempt 2 (active)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'brief — attempt 1 (approved)' })).toBeVisible();
  const reopened = page.getByRole('region', { name: 'brief attempt 2' });
  // Numbers restart in each attempt: the approved copy carried over is 1, the edit is 2.
  await expect(output(reopened, HYPOTHESIS)).toContainText('version 2');
});

test('3. a decision with a stale package hash is refused, and the page says so', async ({
  page,
}) => {
  const path = await draftedAndSubmitted(page, 'report lost cards');
  const form = page.getByRole('form', { name: 'Decide for product-owner' });
  await expect(form).toBeVisible();

  // Meanwhile, in another tab, the package is replaced by a newer one.
  const other = await page.context().newPage();
  await other.goto(path);
  await editHypothesis(other, 'A later edit from another tab.');
  await other.goto(path);
  await submitForReview(other);
  await other.close();

  await form.getByRole('button', { name: 'Decide' }).click();

  await expect(page.getByRole('alert')).toContainText(
    /package changed after you opened it|gate is no longer open/,
  );
  await expect(page.getByText('Status: active')).toBeVisible();
});

test('4. with SEPARATION_OF_DUTIES=editors, the package author cannot approve it', async ({
  browser,
}) => {
  const author = await browser.newContext({ baseURL: EDITORS_BARRED_URL });
  const authorPage = await author.newPage();
  await signIn(authorPage, OWNER);
  const path = await draftedAndSubmitted(authorPage, 'pay fines online');

  await decide(authorPage, 'Approve');

  await expect(authorPage.getByRole('alert')).toContainText(/edited|separation of duties/i);
  await expect(authorPage.getByText('Status: active')).toBeVisible();
  await author.close();

  const reviewer = await browser.newContext({ baseURL: EDITORS_BARRED_URL });
  const reviewerPage = await reviewer.newPage();
  await signIn(reviewerPage, {
    userId: 'e2e-reviewer',
    name: 'Synthetic Reviewer',
    roles: ['product-owner'],
  });
  await reviewerPage.goto(path);
  await decide(reviewerPage, 'Approve');
  await expect(reviewerPage.getByText('Status: awaiting_stage')).toBeVisible();
  await reviewer.close();
});

test('5. every action appears in the timeline, and the hash chain verifies', async ({ page }) => {
  await draftedAndSubmitted(page, 'reserve new titles');
  await decide(page, 'Request changes', 'Name the pilot branch.');
  await expect(page.getByRole('heading', { name: 'brief — attempt 1 (active)' })).toBeVisible();
  // The timeline loads with the page, so load it again to see the actions just taken.
  await page.reload();

  const timeline = page.getByRole('region', { name: 'Timeline' });
  for (const sentence of [
    /Synthetic Owner created the request/,
    /Agent drafted/,
    /Synthetic Owner saved version 2/,
    /Synthetic Owner submitted the Brief package/,
    /Synthetic Owner requested changes to the Brief package/,
  ]) {
    await expect(timeline.getByText(sentence).first()).toBeVisible();
  }
  await timeline.getByRole('button', { name: 'Verify history' }).click();
  await expect(timeline.getByRole('status')).toContainText(/History intact: \d+ events checked/);
});

test('6. each agent run shows provider, model, template version and cost', async ({ page }) => {
  await createRequest(page, uniqueTitle('extend loans'));
  await waitForDraft(page);

  const runs = page.getByRole('region', { name: 'Agent runs' });
  const row = runs.getByRole('row').nth(1);
  await expect(row).toContainText('succeeded');
  for (const fact of ['stub', 'stub-model', 'brief/v3', 'US$ 0.0000']) {
    await expect(row).toContainText(fact);
  }
});

test('rating a draft appears on the Trial page', async ({ page }) => {
  const title = uniqueTitle('return books after hours');
  await createRequest(page, title);
  await waitForDraft(page);

  const rate = page.getByRole('form', { name: 'Rate this draft' });
  await rate.getByLabel('Rating').selectOption({ label: 'Useful starting point' });
  await rate.getByLabel('Comment (optional)').fill('Good structure.');
  await rate.getByRole('button', { name: 'Save rating' }).click();
  await expect(rate.getByText('Saved')).toBeVisible();

  await page.getByRole('link', { name: 'Trial' }).click();
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('Useful starting point');
});
