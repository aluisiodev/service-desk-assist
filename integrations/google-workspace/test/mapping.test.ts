import { CATEGORIES, CATEGORY_LABELS, IMPACTS, PRIORITY_LABELS, TICKET_TYPES } from '@sda/domain';
import { describe, expect, it } from 'vitest';
import { loadGs, plain } from './load-gs';

interface Result {
  status: string;
  ticketId?: string;
  priority?: string;
  reason: string;
  slaDue?: string | null;
  kbArticle?: { title: string; body: string } | null;
}

interface Mapping {
  QUESTIONS: Record<string, string>;
  OPTIONS: Record<string, Record<string, string | boolean>>;
  PRIORITY_NAMES: Record<string, string>;
  toTicketPayload(answers: object, aliases?: object): Record<string, unknown>;
  responseFingerprint(spreadsheetId: string, answers: object): string;
  interpretApiResponse(http: number, body: string): Result;
  shouldRetry(http: number): boolean;
  retryDelayMs(attempt: number, retryAfter: string | null): number;
  parseEmailAliases(json: string | null): Record<string, string>;
  asPlainText(value: unknown): string;
  buildConfirmationEmail(result: Result, deadline: string): { subject: string; body: string };
}

const m = loadGs<Mapping>(
  ['src/Mapping.gs'],
  [
    'QUESTIONS',
    'OPTIONS',
    'PRIORITY_NAMES',
    'toTicketPayload',
    'responseFingerprint',
    'interpretApiResponse',
    'shouldRetry',
    'retryDelayMs',
    'parseEmailAliases',
    'asPlainText',
    'buildConfirmationEmail',
  ],
);

const answers = {
  Timestamp: new Date('2026-12-22T13:05:07.123Z'),
  'Email Address': ' Ana.Souza@example.com ',
  'What do you need?': 'Report a problem',
  Category: 'Network and VPN',
  Title: 'VPN does not connect',
  'Describe the problem or request': 'It has shown error 809 since this morning.',
  'Who is affected?': 'My team',
  'Does it stop you from working?': 'Yes',
  'Is there a workaround in the meantime?': 'No',
  'Does a commitment today depend on it?': 'No',
};

describe('Mapping.gs: Forms → API', () => {
  it('the options cover exactly the domain values (if the domain changes, this test warns us)', () => {
    expect(Object.values(m.OPTIONS.type!).sort()).toEqual([...TICKET_TYPES].sort());
    expect(Object.values(m.OPTIONS.category!).sort()).toEqual([...CATEGORIES].sort());
    expect(Object.values(m.OPTIONS.impact!).sort()).toEqual([...IMPACTS].sort());
    for (const [label, value] of Object.entries(m.OPTIONS.category!)) {
      expect(CATEGORY_LABELS[value as keyof typeof CATEGORY_LABELS]).toBe(label);
    }
    expect(plain(m.PRIORITY_NAMES)).toEqual(PRIORITY_LABELS);
  });

  it('converts the response into the API body', () => {
    expect(plain(m.toTicketPayload(answers))).toEqual({
      email: 'ana.souza@example.com',
      type: 'INC',
      category: 'network_vpn',
      title: 'VPN does not connect',
      description: 'It has shown error 809 since this morning.',
      impact: 'team',
      blocksWork: true,
      hasWorkaround: false,
      sameDayCommitment: false,
    });
  });

  it('also finds the email when Forms is in Portuguese, and applies the demo alias', () => {
    const { 'Email Address': _en, ...rest } = answers;
    const portuguese = { ...rest, 'Endereço de e-mail': 'person@example.org' };
    const aliases = m.parseEmailAliases('{" Person@Example.org ":"ana.souza@example.com"}');
    expect(m.toTicketPayload(portuguese).email).toBe('person@example.org');
    expect(m.toTicketPayload(portuguese, aliases).email).toBe('ana.souza@example.com');
  });

  it('rejects an unknown option and a response without an email, with a clear message', () => {
    expect(() => m.toTicketPayload({ ...answers, Category: 'Printers' })).toThrow(
      'Answer outside the options for "Category": "Printers".',
    );
    // Names inherited from Object do not count as an option.
    expect(() => m.toTicketPayload({ ...answers, Category: 'constructor' })).toThrow('outside the options');
    const { 'Email Address': _email, ...noEmail } = answers;
    expect(() => m.toTicketPayload(noEmail)).toThrow('without an email');
  });

  it('cuts the description at the maximum the API accepts', () => {
    const long = m.toTicketPayload({ ...answers, 'Describe the problem or request': 'x'.repeat(5000) });
    expect(long.description).toHaveLength(4000);
  });

  it('the same response always has the same identity; another date or another email does not', () => {
    const id = m.responseFingerprint('spreadsheet', answers);
    expect(m.responseFingerprint('spreadsheet', { ...answers, Ticket: 'INC-1', Title: 'edited' })).toBe(id);
    expect(m.responseFingerprint('spreadsheet', { ...answers, 'Email Address': 'b@example.com' })).not.toBe(id);
    const later = { ...answers, Timestamp: new Date('2026-12-22T13:05:07.124Z') };
    expect(m.responseFingerprint('spreadsheet', later)).not.toBe(id);
  });
});

describe('Mapping.gs: API → spreadsheet and email', () => {
  const error = (code: string, message: string, extra = {}) => JSON.stringify({ error: { code, message, ...extra } });

  it('turns each API response into a spreadsheet status', () => {
    const created = {
      ticketId: 'INC-1',
      priority: 'medium',
      reason: 'It gets in the way.',
      slaDue: '2026-12-23T12:00:00.000Z',
    };
    expect(m.interpretApiResponse(201, JSON.stringify(created))).toMatchObject({
      status: 'Opened',
      ticketId: 'INC-1',
      priority: 'Medium',
    });
    expect(
      m.interpretApiResponse(409, error('possible_duplicate', 'It already exists.', { ticketId: 'INC-9' })),
    ).toMatchObject({ status: 'Possible duplicate', ticketId: 'INC-9' });
    expect(m.interpretApiResponse(400, error('validation_error', 'Invalid fields: title.')).status).toBe('Rejected');
    expect(m.interpretApiResponse(404, error('employee_not_found', 'No employee.')).status).toBe('Rejected');
  });

  it('a temporary or configuration failure stays "Pending", even with an HTML error page', () => {
    expect(m.interpretApiResponse(503, error('x', 'Down.')).reason).toBe('Down. (HTTP 503)');
    expect(m.interpretApiResponse(502, '<html>Bad gateway</html>').status).toBe('Pending');
    expect(m.interpretApiResponse(401, error('unauthorized', 'Invalid key.')).status).toBe('Pending');
    expect(m.interpretApiResponse(404, error('not_found', 'Route not found.')).status).toBe('Pending');
    expect(m.interpretApiResponse(0, '').reason).toBe('Could not call the app. (no response from the app)');
    expect(m.interpretApiResponse(200, 'null').status).toBe('Pending');
  });

  it('repeats only on temporary failures, with growing waits and respecting Retry-After', () => {
    expect([0, 429, 500, 503].map(m.shouldRetry)).toEqual([true, true, true, true]);
    expect([201, 400, 401, 404, 409].map(m.shouldRetry)).toEqual([false, false, false, false, false]);
    expect([m.retryDelayMs(1, null), m.retryDelayMs(2, null)]).toEqual([2000, 4000]);
    expect(m.retryDelayMs(1, '6')).toBe(6000);
    expect(m.retryDelayMs(1, '600')).toBe(30_000);
  });

  it("confirmation email: number, priority, deadline and article, without the person's description", () => {
    const mail = m.buildConfirmationEmail(
      {
        status: 'Opened',
        ticketId: 'INC-1',
        priority: 'High',
        reason: 'It stops you from working.',
        kbArticle: { title: 'VPN error 809', body: 'Reinstall the client.' },
      },
      '22 Dec 2026 at 14:20',
    );
    expect(mail.subject).toBe('Ticket INC-1 opened');
    expect(mail.body).toContain('Priority: High. It stops you from working.');
    expect(mail.body).toContain('An analyst will reply by 22 Dec 2026 at 14:20.');
    expect(mail.body).toContain('VPN error 809\nReinstall the client.');
  });

  it('text that would look like a formula goes into the cell as text', () => {
    expect(m.asPlainText('=IMPORTXML("http://x")')).toBe('\'=IMPORTXML("http://x")');
    expect(m.asPlainText('INC-1')).toBe('INC-1');
    expect(m.asPlainText(undefined)).toBe('');
  });

  it('EMAIL_ALIASES: empty is allowed; broken JSON gives an error that explains the format', () => {
    expect(plain(m.parseEmailAliases(null))).toEqual({});
    expect(() => m.parseEmailAliases('person@example.org=ana')).toThrow('EMAIL_ALIASES must be JSON');
  });
});
