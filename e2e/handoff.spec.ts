import { expect, test, type Page } from '@playwright/test';
import { LAURA, THIAGO, freshChat, CAMILA, login, personFor, GUSTAVO, send } from './helpers';

/**
 * O fluxo completo da transferência, com duas pessoas ao mesmo tempo (dois navegadores):
 * a funcionária pede um analista, a analista assume pelo console, responde, devolve ao
 * agent e encerra. As duas telas se atualizam sozinhas (polling).
 */
test('transferência: funcionária pede analista; analista assume, responde, devolve e encerra', async ({ browser }) => {
  const laura = await personFor(browser, LAURA);
  await freshChat(laura);
  await send(laura, 'Quero falar com um analista');
  await expect(laura.getByText(/Transferida para Suporte N1/)).toBeVisible();
  await expect(laura.getByText(/Aguardando um analista/)).toBeVisible();

  // Camila (N1) vê a conversa em "Para você".
  const camila = await personFor(browser, CAMILA);
  await expect(camila).toHaveURL(/\/console$/);
  await filter(camila, 'Para você').click();
  const row = conversationRow(camila, 'Laura Martins');
  await expect(row).toBeVisible();
  await expect(row.getByText('Transferida', { exact: true })).toBeVisible();
  await row.click();

  // Conversa no console: resumo da transferência, histórico com o "por quê?" e o painel de chamados.
  await expect(camila.getByRole('article', { name: 'Resumo da transferência' })).toBeVisible();
  await expect(camila.getByText('Funcionário pediu um analista')).toBeVisible();
  await expect(camila.getByText('Quero falar com um analista').first()).toBeVisible();
  const panel = camila.getByRole('complementary', { name: 'Funcionário e chamados' });
  await expect(panel.getByText('INC-40311')).toBeVisible();

  // Enquanto aguarda, a funcionária continua escrevendo e a analista vê.
  await send(laura, 'Estou com pressa, por favor');
  await expect(camila.getByText('Estou com pressa, por favor')).toBeVisible();

  // Com a equipe, o contador do assistente fica pausado (a conversa com analista não tem limite).
  await expect(laura.getByText(/pausado enquanto um analista atende/)).toBeVisible();

  // Assumir: o agent pausa e os dois lados veem o aviso.
  await camila.getByRole('button', { name: 'Assumir' }).click();
  await expect(camila.getByText(/Camila Duarte assumiu · agent pausado/)).toBeVisible();
  await expect(laura.getByText(/Camila Duarte está atendendo você/)).toBeVisible();

  // Outro analista não consegue assumir nem responder.
  const gustavo = await personFor(browser, GUSTAVO);
  await conversationRow(gustavo, 'Laura Martins').click();
  await expect(gustavo.getByText('Com Camila Duarte').first()).toBeVisible();
  await expect(gustavo.getByRole('button', { name: 'Assumir' })).toHaveCount(0);
  await expect(gustavo.getByText('Camila Duarte está atendendo esta conversa.')).toBeVisible();

  // Responder: chega no chat da funcionária.
  await camila.getByLabel('Resposta para Laura Martins').fill('Oi, Laura! Vou olhar o seu notebook agora.');
  await camila.getByRole('button', { name: 'Enviar' }).click();
  await expect(laura.getByText('Oi, Laura! Vou olhar o seu notebook agora.')).toBeVisible();

  // Devolver ao agent: o assistente volta a responder.
  await camila.getByRole('button', { name: 'Devolver ao agent' }).click();
  await expect(laura.getByText(/devolveu a conversa ao Deskmate/)).toBeVisible();
  await expect(laura.getByText(/Assistente (online|em modo básico)/)).toBeVisible();
  await send(laura, 'Qual o horário do service desk?');
  await expect(laura.getByText('De segunda a sexta, das 8h às 18h').last()).toBeVisible();

  // Encerrar pelo console.
  await camila.getByRole('button', { name: 'Encerrar' }).click();
  await expect(camila.getByText('Encerrada por Camila Duarte').first()).toBeVisible();
  await expect(laura.getByText(/Atendimento encerrado por Camila Duarte/)).toBeVisible();
  await expect(laura.getByLabel('Mensagem')).toBeDisabled();
});

test('chamado vencido vai para o N2 com o motivo e o chamado relacionado', async ({ browser }) => {
  // Pedido de analista logo depois de ver o chamado vencido → N2, motivo "chamado vencido".
  const laura = await personFor(browser, LAURA);
  await freshChat(laura);
  await send(laura, 'Qual o status do INC-40311?');
  await expect(laura.getByRole('article', { name: 'Chamado INC-40311' })).toBeVisible();
  await send(laura, 'Quero falar com um analista');
  await expect(laura.getByText(/Transferida para Suporte N2/)).toBeVisible();

  const gustavo = await personFor(browser, GUSTAVO);
  await filter(gustavo, 'Para você').click();
  const row = conversationRow(gustavo, 'Laura Martins');
  await expect(row.getByText('Transferida · chamado vencido')).toBeVisible();
  await row.click();
  await expect(gustavo.getByText('Chamado com prazo vencido')).toBeVisible();
  await expect(gustavo.getByText('Relacionado à transferência')).toBeVisible();
  await gustavo.getByRole('button', { name: 'Encerrar' }).click();
  await expect(gustavo.getByText('Encerrada por Gustavo Reis').first()).toBeVisible();
});

test('com analista não há limite por minuto nem contador correndo', async ({ browser }) => {
  // O app destes testes usa o limite de 10 mensagens por minuto com o assistente.
  const thiago = await personFor(browser, THIAGO);
  await freshChat(thiago);
  await send(thiago, 'Quero falar com um analista');
  await expect(thiago.getByText(/Transferida para Suporte/)).toBeVisible();
  for (let i = 1; i <= 12; i++) await sendAndWait(thiago, `detalhe número ${i}`);
  await expect(thiago.getByText(/Aguarde/)).toHaveCount(0);
  await expect(thiago.getByText(/1\/30 com o assistente · pausado enquanto um analista atende/)).toBeVisible();
});

test('console no celular: fila → conversa → voltar', async ({ browser }) => {
  const laura = await personFor(browser, LAURA);
  await freshChat(laura);
  await send(laura, 'Qual o horário do service desk?');

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const camila = await context.newPage();
  await login(camila, CAMILA);
  await filter(camila, 'Com o agent').click();
  await conversationRow(camila, 'Laura Martins').click();
  await expect(camila.getByRole('button', { name: 'Voltar para a fila' })).toBeVisible();
  const overflow = await camila.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await camila.getByRole('button', { name: 'Voltar para a fila' }).click();
  await expect(camila.getByRole('heading', { name: 'Fila de atendimento' })).toBeVisible();
});

const conversationRow = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Conversas' }).getByRole('button').filter({ hasText: name }).first();

const filter = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Filtros' }).getByRole('button', { name: new RegExp(`^${label}`) });

/** Envia e espera a mensagem aparecer (o campo só libera depois do envio). */
async function sendAndWait(page: Page, text: string) {
  await send(page, text);
  await expect(page.getByText(text, { exact: true })).toBeVisible();
}
