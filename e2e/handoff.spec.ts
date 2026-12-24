import { expect, test, type Page } from '@playwright/test';
import { ANA, DIEGO, freshChat, JULIANA, login, personFor, RAFAEL, send } from './helpers';

/**
 * The full handoff flow, with two people at the same time (two browsers): the employee asks for an
 * analyst, the analyst takes it in the console, replies, hands it back to the agent and closes it.
 * Both screens refresh themselves (polling).
 */
test('handoff: employee asks for an analyst; analyst takes, replies, hands back and closes', async ({ browser }) => {
  const ana = await personFor(browser, ANA);
  await freshChat(ana);
  await send(ana, 'I want to talk to an analyst');
  await expect(ana.getByText(/Transferred to N1 support/)).toBeVisible();
  await expect(ana.getByText(/Waiting for an analyst. Service-desk assist is paused/)).toBeVisible();

  // Juliana (N1) sees the conversation under "For you".
  const juliana = await personFor(browser, JULIANA);
  await expect(juliana).toHaveURL(/\/console$/);
  await filter(juliana, 'For you').click();
  const row = conversationRow(juliana, 'Ana Souza');
  await expect(row).toBeVisible();
  await expect(row.getByText('Transferred', { exact: true })).toBeVisible();
  await row.click();

  // Console: handoff summary, history with the "why?" and the tickets panel.
  await expect(juliana.getByRole('article', { name: 'Handoff summary' })).toBeVisible();
  await expect(juliana.getByText('Employee asked for an analyst')).toBeVisible();
  await expect(juliana.getByText('I want to talk to an analyst').first()).toBeVisible();
  const panel = juliana.getByRole('complementary', { name: 'Employee and tickets' });
  await expect(panel.getByText('INC-20311')).toBeVisible();

  // While waiting, the employee keeps writing and the analyst sees it.
  await send(ana, 'I am in a hurry, please');
  await expect(juliana.getByText('I am in a hurry, please')).toBeVisible();

  // With the team, the assistant counter is paused (the conversation with an analyst has no limit).
  await expect(ana.getByText(/paused while an analyst helps you/)).toBeVisible();

  // Take: the agent pauses and both sides see the notice.
  await juliana.getByRole('button', { name: 'Take', exact: true }).click();
  await expect(juliana.getByText(/Juliana Costa took over · agent paused/)).toBeVisible();
  await expect(ana.getByText(/Juliana Costa is helping you/)).toBeVisible();

  // Another analyst can neither take it nor reply.
  const rafael = await personFor(browser, RAFAEL);
  await conversationRow(rafael, 'Ana Souza').click();
  await expect(rafael.getByText('With Juliana Costa').first()).toBeVisible();
  await expect(rafael.getByRole('button', { name: 'Take', exact: true })).toHaveCount(0);
  await expect(rafael.getByText('Juliana Costa is handling this conversation.')).toBeVisible();

  // Reply: it reaches the employee's chat.
  await juliana.getByLabel('Reply to Ana Souza').fill('Hi, Ana! I will look at your laptop now.');
  await juliana.getByRole('button', { name: 'Send' }).click();
  await expect(ana.getByText('Hi, Ana! I will look at your laptop now.')).toBeVisible();

  // Hand back to the agent: the assistant answers again.
  await juliana.getByRole('button', { name: 'Hand back to agent' }).click();
  await expect(ana.getByText(/handed the conversation back to Service-desk assist/)).toBeVisible();
  await expect(ana.getByText(/Assistant (online|in basic mode)/)).toBeVisible();
  await send(ana, 'What are the service desk hours?');
  await expect(ana.getByText('Monday to Friday, 8:00 to 18:00').last()).toBeVisible();

  // Close from the console.
  await juliana.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(juliana.getByText('Closed by Juliana Costa').first()).toBeVisible();
  await expect(ana.getByText(/Conversation closed by Juliana Costa/)).toBeVisible();
  await expect(ana.getByLabel('Message')).toBeDisabled();
});

test('an overdue ticket goes to N2 with the reason and the related ticket', async ({ browser }) => {
  // Asking for an analyst right after seeing the overdue ticket → N2, reason "overdue ticket".
  const ana = await personFor(browser, ANA);
  await freshChat(ana);
  await send(ana, 'What is the status of INC-20311?');
  await expect(ana.getByRole('article', { name: 'Ticket INC-20311' })).toBeVisible();
  await send(ana, 'I want to talk to an analyst');
  await expect(ana.getByText(/Transferred to N2 support/)).toBeVisible();

  const rafael = await personFor(browser, RAFAEL);
  await filter(rafael, 'For you').click();
  const row = conversationRow(rafael, 'Ana Souza');
  await expect(row.getByText('Transferred · overdue ticket')).toBeVisible();
  await row.click();
  await expect(rafael.getByText('Overdue ticket', { exact: true })).toBeVisible();
  await expect(rafael.getByText('Related to the handoff')).toBeVisible();
  await rafael.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(rafael.getByText('Closed by Rafael Lima').first()).toBeVisible();
});

test('the analyst updates the ticket with a reply, resolves it and the employee sees it', async ({ browser }) => {
  const diego = await personFor(browser, DIEGO);
  await freshChat(diego);
  await send(diego, 'I want to talk to an analyst');
  await expect(diego.getByText(/Transferred to N\d support/)).toBeVisible();

  const juliana = await personFor(browser, JULIANA);
  await filter(juliana, 'All').click();
  await conversationRow(juliana, 'Diego Ramos').click();
  const panel = juliana.getByRole('complementary', { name: 'Employee and tickets' });
  const ticket = panel.getByRole('listitem').filter({ has: juliana.getByRole('button', { name: /^Resolve / }) });
  await expect(panel.getByText('Checking the service desk…')).toHaveCount(0);
  await expect(ticket).toHaveCount(0);

  // Only after taking the conversation can the analyst save to a ticket and resolve it.
  await juliana.getByRole('button', { name: 'Take', exact: true }).click();
  const resolve = ticket.first().getByRole('button');
  const id = (await resolve.getAttribute('aria-label'))!.replace('Resolve ', '');
  // No ticket behind this handoff: she chooses one and says that this reply is an update.
  const target = juliana.getByLabel('Ticket to update');
  const isUpdate = juliana.getByRole('checkbox', { name: 'Save as an update of' });
  await expect(target).toHaveValue('');
  await expect(isUpdate).toBeDisabled();
  await target.selectOption(id);
  await expect(isUpdate).not.toBeChecked();
  await isUpdate.check();
  await juliana.getByLabel('Reply to Diego Ramos').fill('I am changing the cable now.');
  await juliana.getByRole('button', { name: 'Send' }).click();
  await expect(diego.getByText('I am changing the cable now.')).toBeVisible();
  await expect(isUpdate).not.toBeChecked();
  await expect(juliana.getByText(`Saved to ${id}`)).toBeVisible();

  // She forgets to mark the next one: the console says so and she saves it afterwards.
  await juliana.getByLabel('Reply to Diego Ramos').fill('The new cable is in place.');
  await juliana.getByRole('button', { name: 'Send' }).click();
  await expect(juliana.getByText('Only in the chat')).toBeVisible();
  await juliana.getByRole('button', { name: 'Save to a ticket' }).click();
  await juliana.getByLabel('Ticket for this reply').selectOption(id);
  await juliana.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(juliana.getByText(`Saved to ${id}`)).toHaveCount(2);
  await expect(juliana.getByText('Only in the chat')).toHaveCount(0);

  await resolve.click();
  await panel.getByLabel(/How was it solved/).fill('New network cable.');
  await panel.getByRole('button', { name: 'Mark as resolved' }).click();
  await expect(panel.getByRole('listitem').filter({ hasText: id }).getByText('Resolved')).toBeVisible();
  await expect(target).toHaveCount(0);
  await expect(diego.getByText(`Juliana Costa marked ${id} as resolved`)).toBeVisible();
  await expect(diego.getByText(/How it was solved: New network cable\./)).toBeVisible();
  await juliana.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(juliana.getByText('Closed by Juliana Costa').first()).toBeVisible();
});

test('with an analyst there is no per-minute limit and the counter does not run', async ({ browser }) => {
  // The app in these tests uses the limit of 10 messages per minute with the assistant.
  const diego = await personFor(browser, DIEGO);
  await freshChat(diego);
  await send(diego, 'I want to talk to an analyst');
  await expect(diego.getByText(/Transferred to N\d support/)).toBeVisible();
  for (let i = 1; i <= 12; i++) await sendAndWait(diego, `detail number ${i}`);
  await expect(diego.getByText(/Wait \d+ second/)).toHaveCount(0);
  await expect(diego.getByText(/1\/30 with the assistant · paused while an analyst helps you/)).toBeVisible();
});

test('console on a phone: queue → conversation → back', async ({ browser }) => {
  const ana = await personFor(browser, ANA);
  await freshChat(ana);
  await send(ana, 'What are the service desk hours?');

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const juliana = await context.newPage();
  await login(juliana, JULIANA);
  await filter(juliana, 'With agent').click();
  await conversationRow(juliana, 'Ana Souza').click();
  await expect(juliana.getByRole('button', { name: 'Back to the queue' })).toBeVisible();
  const overflow = await juliana.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await juliana.getByRole('button', { name: 'Back to the queue' }).click();
  await expect(juliana.getByRole('heading', { name: 'Support queue' })).toBeVisible();
});

const conversationRow = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Conversations' }).getByRole('button').filter({ hasText: name }).first();

const filter = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Filters' }).getByRole('button', { name: new RegExp(`^${label}`) });

/** Sends and waits for the message to show up (the field is only released after sending). */
async function sendAndWait(page: Page, text: string) {
  await send(page, text);
  await expect(page.getByText(text, { exact: true })).toBeVisible();
}
