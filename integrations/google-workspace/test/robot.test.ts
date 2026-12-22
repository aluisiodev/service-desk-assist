import { TICKET_STATUSES } from '@sda/domain';
import { describe, expect, it } from 'vitest';
import { createFakeGoogle, FakeSheet, type Cell, type FakeReply, type FakeRequest } from './fake-google';
import { loadGs, plain } from './load-gs';

const SOURCES = ['Config', 'Mapping', 'Report', 'Api', 'Sheet', 'Mail', 'Robot', 'Triggers'].map((f) => `src/${f}.gs`);
const MINUTE = 60_000;
/** Same day as the responses below, at 8:05 in São Paulo. */
const NOW = new Date('2026-12-23T11:05:00.000Z');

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
  'Integration status',
  'Response ID',
];
const response = (status: string, minutesAgo: number, email = 'ana.souza@example.com'): Cell[] => [
  new Date(NOW.getTime() - minutesAgo * MINUTE),
  email,
  'Report a problem',
  'Hardware',
  'Printer does not print',
  'It reports a paper jam.',
  'Only me',
  'No',
  'Yes',
  'No',
  status,
  '',
];

const ticket = (over: object = {}) => ({
  ticketId: 'INC-1',
  title: 'Laptop slow',
  priority: 'medium',
  status: 'awaiting_analyst',
  group: 'N1',
  slaDue: '2026-12-22T17:20:00.000Z',
  ...over,
});
const late = ticket();
const critical = ticket({ ticketId: 'INC-2', title: '=HYPERLINK("http://x")', priority: 'critical', group: 'N2' });
const paused = ticket({ ticketId: 'REQ-3', title: 'Monitor', priority: 'low', status: 'awaiting_user', slaDue: null });
const REPORT = {
  generatedAt: NOW.toISOString(),
  totals: { open: 3, overdue: 1, critical: 1, byPriority: { critical: 1, high: 0, medium: 1, low: 1 } },
  open: [late, critical, paused],
  overdue: [late],
  critical: [critical],
  partial: false,
};

const PROPERTIES = {
  SERVICE_DESK_URL: 'https://app.test',
  WORKSPACE_INTEGRATION_KEY: 'integration-test-key-0123456789-0123456789',
  REPORT_RECIPIENTS: 'rafael@example.org, juliana@example.org',
};
const created: FakeReply = { http: 201, body: { ticketId: 'INC-9', priority: 'medium', reason: 'Ok.', slaDue: null } };
const report: FakeReply = { http: 200, body: REPORT };
const down: FakeReply = { http: 503, body: { error: { code: 'x', message: 'Down.' } } };

function setup(
  rows: Cell[][],
  replies: { tickets?: FakeReply; report?: FakeReply; onRequest?: () => void } = {},
  properties: Record<string, string> = PROPERTIES,
) {
  const requests: FakeRequest[] = [];
  const sheet = new FakeSheet('Form Responses 1', [[...HEADERS], ...rows], 'https://forms');
  const google = createFakeGoogle({
    sheet,
    properties,
    now: NOW,
    fetch: (request) => {
      requests.push(request);
      replies.onRequest?.();
      return request.url.endsWith('/report') ? (replies.report ?? report) : (replies.tickets ?? created);
    },
  });
  const { runDailyRobot } = loadGs<{ runDailyRobot(): void }>(SOURCES, ['runDailyRobot'], {
    ...google.services,
    console: { log: () => {} },
  });
  return {
    ...google,
    sheet,
    run: runDailyRobot,
    sent: () => requests.filter((r) => r.url.endsWith('/tickets')),
    dashboard: () => google.sheetNamed('Dashboard'),
    robotLog: () => google.sheetNamed('Robot log'),
    summary: () => google.emails.find((e) => e.to.includes('rafael')),
  };
}

describe('daily robot', () => {
  it('sends the unfinished responses again and leaves the finished ones alone', () => {
    const t = setup([
      response('Pending', 600, 'bruno.mendes@example.com'),
      response('', 500, 'carla.dias@example.com'), // the trigger never ran
      response('Opened', 400),
      response('Rejected', 300),
      response('Possible duplicate', 200),
      response('Pending', 5), // onFormSubmit may still be working on it
    ]);
    t.run();
    expect(t.sent().map((r) => JSON.parse(r.options.payload).email)).toEqual([
      'bruno.mendes@example.com',
      'carla.dias@example.com',
    ]);
    expect(t.sheet.record(2)).toMatchObject({ Ticket: 'INC-9', 'Integration status': 'Opened' });
    expect(t.sheet.record(7)['Integration status']).toBe('Pending');
    expect(t.robotLog()?.record(2)).toMatchObject({ 'Sent again': 2, Opened: 2, 'Still pending': 0, Errors: '' });
  });

  it('writes the dashboard with totals, table and conditional formatting', () => {
    const t = setup([]);
    t.run();
    const rows = t.dashboard()!.rows;
    expect(rows.slice(3, 5).map((r) => r.slice(0, 2))).toEqual([
      ['Open tickets', 3],
      ['Overdue tickets', 1],
    ]);
    expect(rows.slice(7, 11).map((r) => r.slice(0, 2))).toEqual([
      ['Critical', 1],
      ['High', 0],
      ['Medium', 1],
      ['Low', 1],
    ]);
    expect(rows[12]).toEqual(['Ticket', 'Priority', 'Situation', 'Status', 'Group', 'Deadline', 'Title']);
    expect(rows.slice(13).map((r) => r.slice(0, 4))).toEqual([
      ['INC-1', 'Medium', 'Overdue', 'Waiting for an analyst'],
      ['INC-2', 'Critical', 'On time', 'Waiting for an analyst'],
      ['REQ-3', 'Low', 'Clock paused', 'Waiting for the employee'],
    ]);
    expect(rows[14]![6]).toBe('\'=HYPERLINK("http://x")');
    expect(t.dashboard()!.formatRules.map((r) => [r.text, r.firstRow])).toEqual([
      ['Critical', 14],
      ['Overdue', 14],
    ]);
  });

  it('a second run replaces the dashboard instead of adding to it', () => {
    const t = setup([]);
    t.run();
    const before = t.dashboard()!.rows.length;
    t.run();
    expect(t.dashboard()!.rows).toHaveLength(before);
    expect(t.robotLog()!.rows).toHaveLength(3);
  });

  it('emails the summary to every recipient; with no recipients, it sends none', () => {
    const t = setup([]);
    t.run();
    expect(t.summary()).toMatchObject({
      to: 'rafael@example.org,juliana@example.org',
      subject: 'Service desk today: 3 open, 1 overdue, 1 critical',
    });
    expect(t.summary()?.body).toContain('- INC-1 (Medium, N1, deadline 22 Dec 2026 at 14:20): Laptop slow');
    expect(t.summary()?.body).toContain('https://spreadsheet.test');

    const { REPORT_RECIPIENTS: _none, ...noRecipients } = PROPERTIES;
    const quiet = setup([], {}, noRecipients);
    quiet.run();
    expect(quiet.emails).toHaveLength(0);
    expect(quiet.robotLog()?.record(2)).toMatchObject({ 'Summary sent to': '', Errors: '' });
  });

  it('app down: keeps the old dashboard, warns the analysts, logs it and marks the run as failed', () => {
    const t = setup([response('Pending', 600)], { tickets: down, report: down });
    expect(() => t.run()).toThrow('Report: Down. (HTTP 503)');
    expect(t.dashboard()).toBeUndefined();
    expect(t.summary()?.subject).toBe('Service desk today: the report could not be read');
    expect(t.summary()?.body).toContain('Tickets opened: 0. Still pending: 1.');
    expect(t.robotLog()?.record(2)).toMatchObject({ 'Sent again': 1, 'Still pending': 1 });
    expect(t.locks.size).toBe(0);
  });

  it('if the email fails, the dashboard and the log are still written', () => {
    const t = setup([]);
    t.services.MailApp.sendEmail = () => {
      throw new Error('daily quota');
    };
    expect(() => t.run()).toThrow('Email: daily quota');
    expect(t.dashboard()!.rows.length).toBeGreaterThan(13);
    expect(t.robotLog()?.record(2)).toMatchObject({ 'Open tickets': 3, Errors: 'Email: daily quota' });
  });

  it('stops resending after 2 minutes, so the report still fits in the time Google allows', () => {
    const slow = { onRequest: () => t.advance(90_000) };
    const t = setup([response('Pending', 600), response('Pending', 500), response('Pending', 400)], slow);
    t.run();
    expect(t.sent()).toHaveLength(2);
    expect(t.robotLog()?.record(2)).toMatchObject({ 'Sent again': 2, 'Still pending': 1, 'Open tickets': 3 });
  });

  it('with another run in progress, does nothing', () => {
    const t = setup([response('Pending', 600)]);
    t.locks.add('script');
    t.run();
    expect(t.sent()).toHaveLength(0);
    expect(t.robotLog()).toBeUndefined();
    expect(t.locks.has('script')).toBe(true);
  });
});

describe('Report.gs: pure functions', () => {
  const m = loadGs<{
    TICKET_STATUS_NAMES: Record<string, string>;
    DASHBOARD_TABLE_ROW: number;
    DASHBOARD_COLUMNS: string[];
    parseReport(http: number, body: string): unknown;
    parseRecipients(text: string | null): string[];
    buildDashboard(report: object, format: (iso: string | null) => string): Cell[][];
    buildDailySummary(report: object, run: object, url: string, format: () => string): { body: string };
  }>(
    ['src/Mapping.gs', 'src/Report.gs'],
    [
      'TICKET_STATUS_NAMES',
      'DASHBOARD_TABLE_ROW',
      'DASHBOARD_COLUMNS',
      'parseReport',
      'parseRecipients',
      'buildDashboard',
      'buildDailySummary',
    ],
  );

  it('has a name for every ticket status of the domain', () => {
    expect(Object.keys(m.TICKET_STATUS_NAMES).sort()).toEqual([...TICKET_STATUSES].sort());
  });

  it('every dashboard row has the same width, and the table starts where the formatting expects', () => {
    for (const partial of [false, true]) {
      const rows = m.buildDashboard({ ...REPORT, partial }, () => 'date');
      expect(new Set(rows.map((r) => r.length))).toEqual(new Set([7]));
      expect(plain(rows[m.DASHBOARD_TABLE_ROW - 1])).toEqual(plain(m.DASHBOARD_COLUMNS));
    }
  });

  it('turns an error page or an API error into a message that says what happened', () => {
    expect(() => m.parseReport(502, '<html>')).toThrow('Could not get the report from the app. (HTTP 502)');
    expect(() => m.parseReport(0, '')).toThrow('no response from the app');
    expect(() => m.parseReport(401, '{"error":{"message":"Invalid key."}}')).toThrow('Invalid key. (HTTP 401)');
    expect(() => m.parseReport(200, 'null')).toThrow('HTTP 200');
  });

  it('accepts recipients separated by commas, semicolons or lines', () => {
    expect(plain(m.parseRecipients(' a@x.com, b@x.com;c@x.com\n'))).toEqual(['a@x.com', 'b@x.com', 'c@x.com']);
    expect(plain(m.parseRecipients(null))).toEqual([]);
  });

  it('a long list is cut in the email, saying how many are left', () => {
    const overdue = Array.from({ length: 13 }, (_, i) => ticket({ ticketId: `INC-${i}` }));
    const run = { resent: 0, opened: 0, pending: 0, errors: [] };
    const { body } = m.buildDailySummary({ ...REPORT, overdue }, run, 'url', () => 'date');
    expect(body).toContain('- and 3 more in the spreadsheet');
    expect(body).not.toContain('INC-10');
    expect(body).not.toContain('Google Forms');
  });
});
