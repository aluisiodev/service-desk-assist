import { expect, type Browser, type Page } from '@playwright/test';

export const ANA = 'ana.souza@example.com';
export const BRUNO = 'bruno.tavares@example.com';
export const DIEGO = 'diego.ramos@example.com';
export const RAFAEL = 'rafael.lima@example.com'; // N2 analyst
export const JULIANA = 'juliana.costa@example.com'; // N1 analyst

/** Signs in with the email (demo sign-in: the password is not checked). */
export async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Corporate email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('any-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** One person = one separate browser (its own cookies). */
export async function personFor(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email);
  return page;
}

/** Starts a clean conversation for the employee (closes the previous one, if any). */
export async function freshChat(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/support$/);
  await page.getByRole('button', { name: 'New conversation' }).click();
  await expect(page.getByRole('heading', { name: 'How can I help?' })).toBeVisible();
}

export async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel('Message').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
}
