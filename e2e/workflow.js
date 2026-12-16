// @ts-check
// Steps of the Brief loop as a person takes them in the browser.
import { expect } from '@playwright/test';

/** @typedef {import('@playwright/test').Page} Page */

/** The feature hypothesis artifact, as the Initiative page titles it. */
export const HYPOTHESIS = 'Brief: feature-hypothesis';

/**
 * Create a request through the New request form and wait for its Initiative page.
 * @param {Page} page Signed-in page.
 * @param {string} title Unique synthetic title.
 * @returns {Promise<string>} The Initiative's path, e.g. `/app/initiatives/<id>`.
 */
export async function createRequest(page, title) {
  await page.getByRole('link', { name: 'New request' }).click();
  await page.getByLabel('Title').fill(title);
  await page
    .getByLabel('Business request')
    .fill(
      'Members of a fictional library want to renew their cards online instead of at the desk.',
    );
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
  return new URL(page.url()).pathname;
}

/**
 * Reload until the stage agent has drafted (the job worker runs it within moments).
 * @param {Page} page Page on the Initiative.
 * @returns {Promise<void>} Resolves once the feature hypothesis has a version.
 */
export async function waitForDraft(page) {
  await expect(async () => {
    await page.reload();
    await expect(output(page, HYPOTHESIS).getByRole('link')).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
}

/**
 * The line of the Brief's outputs list for one artifact.
 * @param {Page | import('@playwright/test').Locator} page Page on the Initiative, or one stage
 *   run's section of it.
 * @param {string} title Artifact title.
 * @returns {import('@playwright/test').Locator} The list item.
 */
export function output(page, title) {
  return page.getByRole('listitem').filter({ hasText: `${title}:` });
}

/**
 * Edit the feature hypothesis's latest version and save it as a new version.
 * @param {Page} page Page on the Initiative.
 * @param {string} text Text to add.
 * @returns {Promise<void>} Resolves on the new version's page.
 */
export async function editHypothesis(page, text) {
  await output(page, HYPOTHESIS).getByRole('link').click();
  await page.getByRole('link', { name: 'Edit' }).click();
  const content = page.getByLabel(/^Content/);
  await content.fill(`${await content.inputValue()}\n\n${text}\n`);
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
}

/**
 * Submit the stage outputs for review from the Initiative page.
 * @param {Page} page Page on the Initiative.
 * @returns {Promise<void>} Resolves once submitted.
 */
export async function submitForReview(page) {
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted. Package hash')).toBeVisible();
}

/**
 * Decide the open gate.
 * @param {Page} page Page on the Initiative.
 * @param {'Approve' | 'Request changes'} outcome Outcome.
 * @param {string} [feedback] Feedback (required to request changes).
 * @returns {Promise<void>} Resolves once the decision is sent.
 */
export async function decide(page, outcome, feedback) {
  const form = page.getByRole('form', { name: 'Decide for product-owner' });
  await form.getByLabel(outcome).check();
  if (feedback !== undefined) {
    await form.getByLabel(/^Feedback/).fill(feedback);
  }
  await form.getByRole('button', { name: 'Decide' }).click();
}
