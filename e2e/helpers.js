// @ts-check
// Helpers for the end-to-end tests. People are synthetic; every Initiative title is unique.
import { expect } from '@playwright/test';

/** @typedef {import('@playwright/test').Page} Page */

/** The platform's five roles, as the dev sign-in form lists them. */
export const ROLES = /** @type {const} */ ([
  'requester',
  'contributor',
  'product-owner',
  'auditor',
  'platform-admin',
]);

/**
 * Sign in through the dev sign-in form (local only) as a synthetic person with these roles.
 * @param {Page} page Page.
 * @param {{ userId: string, name: string, roles: ReadonlyArray<string> }} person Who signs in.
 * @returns {Promise<void>} Resolves once signed in.
 */
export async function signIn(page, { userId, name, roles }) {
  await page.goto('/app/');
  await page.getByLabel('User ID').fill(userId);
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(`${userId}@example.com`);
  for (const role of ROLES) {
    await page.getByRole('checkbox', { name: role, exact: true }).setChecked(roles.includes(role));
  }
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

/**
 * A unique synthetic title, so tests sharing a database never see each other's Initiatives.
 * @param {string} what What the request is about.
 * @returns {string} The title.
 */
export function uniqueTitle(what) {
  return `Synthetic: ${what} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
