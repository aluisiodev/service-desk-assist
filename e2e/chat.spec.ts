import { expect, test } from '@playwright/test';
import { ANA, freshChat, login, send } from './helpers';

test.describe('employee chat (basic mode)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ANA);
    await freshChat(page);
  });

  test('checks the tickets, shows the overdue one and the decision record ("why?")', async ({ page }) => {
    await send(page, 'What is the status of my tickets?');

    const list = page.getByRole('list', { name: 'Your tickets' });
    await expect(list).toBeVisible();
    await expect(list.getByText('INC-20311')).toBeVisible();
    await expect(list.getByText('Overdue')).toBeVisible();

    await page.getByRole('button', { name: 'why?' }).last().click();
    await expect(page.getByText('Answered by')).toBeVisible();
    await expect(page.getByText('service desk rules (no AI)').last()).toBeVisible();
    await expect(page.getByText('checked your tickets').last()).toBeVisible();
  });

  test('choosing a ticket from the list shows the card with the deadline', async ({ page }) => {
    await send(page, 'What is the status of my tickets?');
    await page.getByRole('list', { name: 'Your tickets' }).getByText('Laptop slow after Windows update').click();
    const card = page.getByRole('article', { name: 'Ticket INC-20311' });
    await expect(card).toBeVisible();
    await expect(card.getByText('overdue')).toBeVisible();
  });

  test('privacy: someone else\'s ticket shows up as "not found"', async ({ page }) => {
    // INC-20330 exists, but it is Bruno's: Ana gets the same answer as for a nonexistent number.
    await send(page, 'What is the status of INC-20330?');
    await expect(page.getByText('I could not find INC-20330 among your tickets')).toBeVisible();
  });

  test('information for a ticket is only saved after Confirm', async ({ page }) => {
    await send(page, 'REQ-10442: the manager approved it yesterday');
    const draft = page.getByRole('article', { name: /^Draft D-/ });
    await expect(draft.getByText('Waiting for confirmation')).toBeVisible();
    await draft.getByRole('button', { name: 'Confirm' }).click();
    await expect(draft.getByText('Confirmed')).toBeVisible();
    await expect(page.getByText('I added the information to REQ-10442')).toBeVisible();
  });

  test('says who reads the messages, and a password is not kept', async ({ page, request }) => {
    await expect(page.getByText('The support team reads what you write. Do not send passwords.')).toBeVisible();
    await send(page, 'My password is Abc123! and the VPN fails');
    await expect(page.getByText('My password is [password removed] and the VPN fails')).toBeVisible();
    await expect(page.getByText('Abc123!')).toHaveCount(0);
    expect(await (await request.get('/api/health')).json()).toEqual({ status: 'ok' });
  });

  test('the conversation survives a page reload', async ({ page }) => {
    await send(page, 'What are the service desk hours?');
    await expect(page.getByText('Monday to Friday, 8:00 to 18:00').last()).toBeVisible();
    await page.reload();
    await expect(page.getByText('What are the service desk hours?')).toBeVisible();
    await expect(page.getByText(/1\/30 assistant messages/)).toBeVisible();
  });

  test('phone: no horizontal scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await send(page, 'What is the status of my tickets?');
    await expect(page.getByRole('list', { name: 'Your tickets' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
