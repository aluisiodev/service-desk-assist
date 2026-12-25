import { expect, test } from '@playwright/test';
import { BRUNO, JULIANA } from './helpers';

test.describe('screens in Portuguese', () => {
  test('follow the browser, in the chat and in the console', async ({ browser }) => {
    const open = async (email: string) => {
      const context = await browser.newContext({ locale: 'pt-BR' });
      const page = await context.newPage();
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
      await page.getByLabel('E-mail corporativo').fill(email);
      await page.getByLabel('Senha', { exact: true }).fill('qualquer');
      await page.getByRole('button', { name: 'Entrar' }).click();
      return page;
    };

    const employee = await open(BRUNO);
    await employee.getByRole('button', { name: 'Nova conversa' }).click();
    await expect(employee.getByRole('heading', { name: 'Como posso ajudar?' })).toBeVisible();
    await employee.getByRole('button', { name: 'Qual é o status dos meus chamados?' }).click();
    await expect(employee.getByText('consultei seus chamados').first()).toBeVisible();
    // The answers, without AI, are in Portuguese too, and so is what their buttons send.
    const send = async (text: string) => {
      await employee.getByLabel('Mensagem').fill(text);
      await employee.getByRole('button', { name: 'Enviar' }).click();
    };
    await send('Quanto tenho de férias?');
    await expect(employee.getByText(/^Este assunto não é de TI/)).toBeVisible();
    await send('Minha VPN mostra o erro 809');
    await expect(employee.getByText(/^Encontrei isto na central de ajuda/)).toBeVisible();
    await employee.getByRole('button', { name: 'Falar com um analista' }).last().click();
    // The notice is stored in English and read in Portuguese.
    await expect(employee.getByText(/Transferida para o suporte N\d/)).toBeVisible();

    const analyst = await open(JULIANA);
    await expect(analyst.getByRole('heading', { name: 'Fila de atendimento' })).toBeVisible();
    await analyst.getByRole('button', { name: /^Todas/ }).click();
    await analyst
      .getByRole('list', { name: 'Conversas' })
      .getByRole('button', { name: /Bruno Tavares/ })
      .first()
      .click();
    await analyst.getByRole('button', { name: 'Assumir', exact: true }).click();
    await expect(employee.getByText('Juliana Costa está ajudando você.')).toBeVisible();
    await analyst.getByRole('button', { name: 'Encerrar', exact: true }).click();
    await expect(employee.getByText('Esta conversa foi encerrada.')).toBeVisible();
  });

  test('the button changes the language, keeps what was typed and is remembered', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Corporate email').fill('someone@example.com');
    await page.getByRole('button', { name: 'Português' }).click();
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await expect(page.getByLabel('E-mail corporativo')).toHaveValue('someone@example.com');

    await page.getByLabel('Senha', { exact: true }).fill('qualquer');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByText('Não encontramos este e-mail corporativo.')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
});
