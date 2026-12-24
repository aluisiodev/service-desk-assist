import { expect, test, type Page } from '@playwright/test';
import { ANA, RAFAEL } from './helpers';

const APP = 'http://localhost:3101';
test.use({ baseURL: APP });

async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Acme' }).click();
  await page.getByLabel('Account').fill(email);
  await page.getByRole('button', { name: 'Choose' }).click();
}

test.describe('real sign-in (OpenID Connect)', () => {
  test('the employee lands in support and the analyst in the console, with no password in the app', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Password')).toHaveCount(0);

    await signInAs(page, ANA);
    await expect(page).toHaveURL(`${APP}/support`);
    await expect(page.getByText('Ana Souza').first()).toBeVisible();
    await page.goto('/console');
    await expect(page).toHaveURL(`${APP}/support`);
    const cookies = await page.context().cookies();
    expect(cookies.map((c) => c.name)).toEqual(['sda_session']);
    expect(cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax', expires: -1 });

    await page.getByRole('button', { name: 'Sign out' }).last().click();
    await expect(page).toHaveURL(`${APP}/login`);
    await signInAs(page, RAFAEL);
    await expect(page).toHaveURL(`${APP}/console`);
  });

  test('an account outside the directory does not enter', async ({ page }) => {
    await signInAs(page, 'nobody@example.com');
    await expect(page.getByText('This account is not registered in the service desk')).toBeVisible();
    await page.goto('/support');
    await expect(page).toHaveURL(`${APP}/login`);
  });

  test('an answer that this browser did not ask for is refused', async ({ page }) => {
    await page.goto('/api/auth/callback?code=stolen&state=stolen');
    await expect(page.getByText('took too long or was started in another window')).toBeVisible();
    // Made-up problems in the address are not shown.
    await page.goto('/login?problem=<b>call+555</b>');
    await expect(page.getByText('call 555')).toHaveCount(0);
  });

  test('the demo sign-in is not a way around it, and the other way too', async ({ page, request }) => {
    // The session of the demo app (port 3100) is in the same database.
    await page.goto('http://localhost:3100/login');
    await page.getByLabel('Corporate email').fill(RAFAEL);
    await page.getByLabel('Password', { exact: true }).fill('any-password');
    const submitted = page.waitForRequest((r) => r.method() === 'POST');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const form = await submitted;
    await expect(page).toHaveURL('http://localhost:3100/console');

    // The same form, sent straight to the app with the real sign-in.
    const { 'next-action': action, 'content-type': type } = await form.allHeaders();
    const forged = await request.post(`${APP}/login`, {
      headers: { 'next-action': action!, 'content-type': type!, origin: APP },
      data: form.postDataBuffer()!,
    });
    expect(await forged.text()).toContain('Sign in with your company account.');
    expect(forged.headers()['set-cookie']).toBeUndefined();

    // Cookies do not separate ports, so the browser sends the same one here.
    await page.goto('/console');
    await expect(page).toHaveURL(`${APP}/login`);

    expect((await request.get('http://localhost:3100/api/auth/login', { maxRedirects: 0 })).status()).toBe(404);
  });
});
