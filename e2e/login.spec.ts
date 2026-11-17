import { expect, test } from '@playwright/test';
import { LAURA, login, GUSTAVO } from './helpers';

test.describe('login', () => {
  test('funcionário entra no atendimento e analista no console', async ({ page }) => {
    await login(page, LAURA);
    await expect(page).toHaveURL(/\/atendimento$/);
    await expect(page.getByText('Laura Martins').first()).toBeVisible();

    await page.getByRole('button', { name: 'Sair' }).last().click();
    await expect(page).toHaveURL(/\/login$/);

    await login(page, GUSTAVO);
    await expect(page).toHaveURL(/\/console$/);
    await expect(page.getByRole('heading', { name: 'Fila de atendimento' })).toBeVisible();
  });

  test('e-mail fora do diretório mostra erro e não entra', async ({ page }) => {
    await login(page, 'ninguem@empresa.example');
    await expect(page.getByText('Não encontramos esse e-mail corporativo')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('funcionário não acessa o console', async ({ page }) => {
    await login(page, LAURA);
    await expect(page).toHaveURL(/\/atendimento$/);
    await page.goto('/console');
    await expect(page).toHaveURL(/\/atendimento$/);
    const api = await page.request.get('/api/console/queue');
    expect(api.status()).toBe(403);
  });
});
