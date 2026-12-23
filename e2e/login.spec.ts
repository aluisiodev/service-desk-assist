import { expect, test } from '@playwright/test';
import { ANA, login, RAFAEL } from './helpers';

test.describe('login', () => {
  test('an employee lands in support and an analyst in the console', async ({ page }) => {
    await login(page, ANA);
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByText('Ana Souza').first()).toBeVisible();
    // This page is plain http, where Safari would drop a secure cookie.
    expect((await page.context().cookies()).find((c) => c.name === 'sda_session')?.secure).toBe(false);

    await page.getByRole('button', { name: 'Sign out' }).last().click();
    await expect(page).toHaveURL(/\/login$/);

    await login(page, RAFAEL);
    await expect(page).toHaveURL(/\/console$/);
    await expect(page.getByRole('heading', { name: 'Support queue' })).toBeVisible();
  });

  test('an email outside the directory shows an error and does not sign in', async ({ page }) => {
    await login(page, 'nobody@example.com');
    await expect(page.getByText('We could not find this corporate email')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('the integration service account cannot sign in to the app', async ({ page }) => {
    await login(page, 'workspace.integration@example.com');
    await expect(page.getByText('We could not find this corporate email')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('an employee cannot open the console', async ({ page }) => {
    await login(page, ANA);
    await expect(page).toHaveURL(/\/support$/);
    await page.goto('/console');
    await expect(page).toHaveURL(/\/support$/);
    const api = await page.request.get('/api/console/queue');
    expect(api.status()).toBe(403);
  });
});
