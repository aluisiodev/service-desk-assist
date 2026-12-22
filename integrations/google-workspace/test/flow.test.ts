import { describe, expect, it } from 'vitest';
import { createFakeGoogle, FakeSheet, type Cell, type FakeReply, type FakeRequest } from './fake-google';
import { loadGs } from './load-gs';

const SOURCES = ['Config', 'Mapping', 'Report', 'Api', 'Sheet', 'Mail', 'Robot', 'Triggers'].map((f) => `src/${f}.gs`);

interface Script {
  onFormSubmit(e: unknown): void;
  reprocessLastResponse(): void;
  installTriggers(): void;
}

const HEADERS = [
  'Timestamp',
  'Email Address',
  'What do you need?',
  'Category',
  'Title',
  'Describe the problem or request',
  'Who is affected?',
  'Does it stop you from working?',
  'Is there a workaround in the meantime?',
  'Does a commitment today depend on it?',
];
const RESPONSE: Cell[] = [
  new Date('2026-12-22T13:05:07.123Z'),
  'person@example.org',
  'Report a problem',
  'Hardware',
  'Printer does not print',
  'It reports a paper jam, but there is nothing there.',
  'Only me',
  'No',
  'Yes',
  'No',
];
const PROPERTIES = {
  SERVICE_DESK_URL: 'https://app.test/',
  WORKSPACE_INTEGRATION_KEY: 'integration-test-key-0123456789-0123456789',
  EMAIL_ALIASES: '{"person@example.org":"ana.souza@example.com"}',
};
const created: FakeReply = {
  http: 201,
  body: { ticketId: 'INC-1', priority: 'medium', reason: 'It gets in the way.', slaDue: '2026-12-23T17:20:00.000Z' },
};
const unavailable: FakeReply = { http: 503, body: { error: { code: 'x', message: 'Down.' } } };

/** Builds the spreadsheet with one response; each HTTP call uses up one item of `replies` (the last one repeats). */
function setup(replies: (FakeReply | Error)[], properties: Record<string, string> = PROPERTIES) {
  const requests: FakeRequest[] = [];
  // A "tight" sheet with no spare columns, like one that a person trimmed.
  const sheet = new FakeSheet('Form Responses 1', [[...HEADERS], [...RESPONSE]], 'https://forms', 10);
  const google = createFakeGoogle({
    sheet,
    properties,
    fetch: (request) => {
      requests.push(request);
      const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  const script = loadGs<Script>(SOURCES, ['onFormSubmit', 'reprocessLastResponse', 'installTriggers'], google.services);
  const submit = () => script.onFormSubmit({ range: sheet.getRange(2, 1) });
  return {
    ...google,
    script,
    sheet,
    requests,
    replies,
    submit,
    keys: () => requests.map((r) => r.options.headers['Idempotency-Key']),
  };
}

describe('Apps Script: from Forms to email', () => {
  it('opens the ticket, fills in the spreadsheet, sends the confirmation and writes to the Log', () => {
    const t = setup([created]);
    t.submit();

    expect(t.requests[0]?.url).toBe('https://app.test/api/integrations/workspace/tickets');
    expect(t.requests[0]?.options.headers['x-integration-key']).toBe(PROPERTIES.WORKSPACE_INTEGRATION_KEY);
    expect(JSON.parse(t.requests[0]!.options.payload)).toMatchObject({ email: 'ana.souza@example.com' });

    const row = t.sheet.record(2);
    expect(row).toMatchObject({
      Ticket: 'INC-1',
      Priority: 'Medium',
      Reason: 'It gets in the way.',
      Deadline: '23 Dec 2026 at 14:20',
      'Integration status': 'Opened',
    });
    expect(row['Response ID']).toMatch(/^forms-[0-9a-f]{64}$/);
    expect(t.keys()).toEqual([row['Response ID']]);

    // The confirmation goes to whoever answered, not to the employee behind the alias.
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ to: 'person@example.org', subject: 'Ticket INC-1 opened' });
    expect(t.emails[0]?.body).not.toContain('paper jam');

    expect(t.log()?.record(2)).toMatchObject({ HTTP: 201, Attempts: 1, Result: 'Opened' });
  });

  it('sending the same response again uses the same key and sends no other email', () => {
    const t = setup([created]);
    t.submit();
    t.script.reprocessLastResponse();
    expect(new Set(t.keys()).size).toBe(1);
    expect(t.requests).toHaveLength(2);
    expect(t.emails).toHaveLength(1);

    // Even if someone erases the key column, it is recalculated to the same value.
    t.sheet.rows[1]![t.sheet.rows[0]!.indexOf('Response ID')] = '';
    t.submit();
    expect(new Set(t.keys()).size).toBe(1);
  });

  it('temporary failure: tries again with the same key until it works', () => {
    const t = setup([new Error('DNS'), unavailable, created]);
    t.submit();
    expect(t.requests).toHaveLength(3);
    expect(new Set(t.keys()).size).toBe(1);
    expect(t.sleeps).toEqual([2000, 4000]);
    expect(t.sheet.record(2)['Integration status']).toBe('Opened');
    expect(t.log()?.record(2)).toMatchObject({ HTTP: 201, Attempts: 3 });
  });

  it('app down: the row stays "Pending" and a later resend opens the ticket', () => {
    const t = setup([unavailable]);
    t.submit();
    expect(t.requests).toHaveLength(3);
    expect(t.sheet.record(2)).toMatchObject({ Ticket: '', 'Integration status': 'Pending' });
    expect(t.emails).toHaveLength(0);

    t.replies.splice(0, 1, created);
    t.script.reprocessLastResponse();
    expect(t.sheet.record(2)).toMatchObject({ Ticket: 'INC-1', 'Integration status': 'Opened' });
    expect(t.emails).toHaveLength(1);
    expect(new Set(t.keys()).size).toBe(1);
  });

  it('an open ticket does not go back to "Pending" if the resend fails', () => {
    const t = setup([created]);
    t.submit();
    t.replies.splice(0, 1, unavailable);
    t.submit();
    expect(t.sheet.record(2)).toMatchObject({ Ticket: 'INC-1', 'Integration status': 'Opened' });
    expect(t.log()?.record(3)).toMatchObject({ HTTP: 503, Result: 'Pending' });
  });

  it('duplicate and rejection: a single attempt, status in the spreadsheet and no email', () => {
    const duplicate = { code: 'possible_duplicate', message: 'INC-9 already exists.', ticketId: 'INC-9' };
    const a = setup([{ http: 409, body: { error: duplicate } }]);
    a.submit();
    expect(a.sheet.record(2)).toMatchObject({ Ticket: 'INC-9', 'Integration status': 'Possible duplicate' });

    const b = setup([{ http: 404, body: { error: { code: 'employee_not_found', message: 'No employee.' } } }]);
    b.submit();
    expect(b.sheet.record(2)).toMatchObject({ Reason: 'No employee.', 'Integration status': 'Rejected' });

    expect([a.requests.length, b.requests.length, a.emails.length, b.emails.length]).toEqual([1, 1, 0, 0]);
  });

  it('if only the email fails, the ticket stays "Opened" and the Log says why', () => {
    const t = setup([created]);
    t.services.MailApp.sendEmail = () => {
      throw new Error('daily quota');
    };
    t.submit();
    expect(t.sheet.record(2)['Integration status']).toBe('Opened');
    expect(t.log()?.record(2).Detail).toBe('Ticket opened, but the email was not sent: daily quota');
  });

  it('without configuration, does not call the API and explains what is missing', () => {
    const t = setup([created], { ...PROPERTIES, SERVICE_DESK_URL: 'http://no-https.test' });
    t.submit();
    expect(t.requests).toHaveLength(0);
    expect(t.sheet.record(2)).toMatchObject({
      Reason: 'Set SERVICE_DESK_URL (starting with https://).',
      'Integration status': 'Pending',
    });
    expect(() => t.script.installTriggers()).toThrow('SERVICE_DESK_URL');
  });

  it('installTriggers can run twice without creating repeated triggers', () => {
    const t = setup([created]);
    t.script.installTriggers();
    t.script.installTriggers();
    expect(t.triggers).toEqual([{ handler: 'onFormSubmit' }, { handler: 'runDailyRobot' }]);
    expect(t.sheet.rows[0]).toHaveLength(HEADERS.length + 6);
  });
});
