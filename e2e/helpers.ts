import { expect, type Browser, type Page } from '@playwright/test';

export const LAURA = 'laura.martins@empresa.example';
export const THIAGO = 'thiago.lopes@empresa.example';
export const GUSTAVO = 'gustavo.reis@empresa.example'; // analista N2
export const CAMILA = 'camila.duarte@empresa.example'; // analista N1

/** Entra com o e-mail (a senha não é verificada neste ambiente de demonstração). */
export async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('E-mail corporativo').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('qualquer-senha');
  await page.getByRole('button', { name: 'Entrar' }).click();
}

/** Uma pessoa = um navegador separado (cookies próprios). */
export async function personFor(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email);
  return page;
}

/** Começa uma conversa limpa para o funcionário (encerra a anterior, se houver). */
export async function freshChat(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/atendimento$/);
  await page.getByRole('button', { name: 'Nova conversa' }).click();
  await expect(page.getByRole('heading', { name: 'Como posso ajudar?' })).toBeVisible();
}

export async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel('Mensagem').fill(text);
  await page.getByRole('button', { name: 'Enviar' }).click();
}
