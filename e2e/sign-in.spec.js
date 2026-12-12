// @ts-check
import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

test('sign-in is required: the app shows only the sign-in screen without a session', async ({
  page,
}) => {
  await page.goto('/app/initiatives');

  await expect(page.getByRole('heading', { name: 'Dev sign-in (local only)' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  const response = await page.request.get('/initiatives');
  expect(response.status()).toBe(401);
});

test('a person without a role sees "no access" and can sign out', async ({ page }) => {
  await signIn(page, { userId: 'e2e-norole', name: 'Synthetic Visitor', roles: [] });

  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
  await expect(page.getByText('you have no role on the platform yet')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Dev sign-in (local only)' })).toBeVisible();
});

test('a person with a role reaches the inbox and the data banner is not shown with the stub', async ({
  page,
}) => {
  await signIn(page, {
    userId: 'e2e-requester',
    name: 'Synthetic Requester',
    roles: ['requester'],
  });

  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New request' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trial' })).toHaveCount(0);
  await expect(page.getByRole('note')).toHaveCount(0);
});
