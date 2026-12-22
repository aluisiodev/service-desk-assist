/**
 * PURE functions of the daily robot: API report → Dashboard sheet and summary email.
 * Like Mapping.gs, they call no Google service, so the tests run them in Node.
 */

const DASHBOARD_COLUMNS = ['Ticket', 'Priority', 'Situation', 'Status', 'Group', 'Deadline', 'Title'];
/** Row of the table header in the Dashboard. The totals above it have a fixed size. */
const DASHBOARD_TABLE_ROW = 13;

const SITUATION = { OVERDUE: 'Overdue', PAUSED: 'Clock paused', ON_TIME: 'On time' };

/** Written for the analyst: in the app, "awaiting_user" reads "Waiting for you" because the employee sees it. */
const TICKET_STATUS_NAMES = {
  awaiting_analyst: 'Waiting for an analyst',
  in_progress: 'In progress',
  awaiting_user: 'Waiting for the employee',
  approved: 'Approved',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** The email lists only the first ones; the rest is in the Dashboard. */
const EMAIL_LIST_MAX = 10;

/** API response → report, or an error that says what happened. */
function parseReport(http, bodyText) {
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch (err) {
    // HTML error page: falls into the error below.
  }
  if (http === 200 && body && body.totals) return body;
  const message = (body && body.error && body.error.message) || 'Could not get the report from the app.';
  throw new Error(`${message} (${describeHttp(http)})`);
}

/** Who decides what is overdue is the API (business hours, paused clock). The script only copies it. */
function situationOf(ticket, report) {
  if (report.overdue.some((t) => t.ticketId === ticket.ticketId)) return SITUATION.OVERDUE;
  return ticket.slaDue ? SITUATION.ON_TIME : SITUATION.PAUSED;
}

/** Report → rows of the Dashboard sheet, all with the same width (setValues requires it). */
function buildDashboard(report, formatDateTime) {
  const totals = report.totals;
  const rows = [
    ['Service desk dashboard'],
    ['Updated on', formatDateTime(report.generatedAt)],
    report.partial ? ['The list hit the maximum the app returns: there may be more tickets than the ones shown.'] : [],
    ['Open tickets', totals.open],
    ['Overdue tickets', totals.overdue],
    [],
    ['Open by priority'],
    [PRIORITY_NAMES.critical, totals.byPriority.critical],
    [PRIORITY_NAMES.high, totals.byPriority.high],
    [PRIORITY_NAMES.medium, totals.byPriority.medium],
    [PRIORITY_NAMES.low, totals.byPriority.low],
    [],
    DASHBOARD_COLUMNS,
  ];
  report.open.forEach((t) =>
    rows.push([
      t.ticketId,
      PRIORITY_NAMES[t.priority] || t.priority,
      situationOf(t, report),
      TICKET_STATUS_NAMES[t.status] || t.status,
      t.group,
      formatDateTime(t.slaDue),
      // The title was typed by a person: without this, "=..." would become a formula.
      asPlainText(t.title),
    ]),
  );
  return rows.map((row) => DASHBOARD_COLUMNS.map((_, i) => (row[i] === undefined || row[i] === null ? '' : row[i])));
}

/** Summary email. `report` is null when the app did not answer: the team has to know about that too. */
function buildDailySummary(report, run, spreadsheetUrl, formatDateTime) {
  const lines = ['Good morning!', ''];
  if (report) {
    const t = report.totals;
    lines.push(`Open: ${t.open}. Overdue: ${t.overdue}. Critical: ${t.critical}.`, '');
    lines.push('Overdue', ...listTickets(report.overdue, formatDateTime), '');
    lines.push('Critical', ...listTickets(report.critical, formatDateTime), '');
  } else {
    lines.push('The report could not be read today, so the dashboard still shows the previous one.');
    lines.push(`Reason: ${run.errors.join(' | ')}`, '');
  }
  if (run.resent || run.pending) {
    lines.push(
      'Google Forms',
      `Responses sent again: ${run.resent}. Tickets opened: ${run.opened}. Still pending: ${run.pending}.`,
      '',
    );
  }
  lines.push(`Spreadsheet: ${spreadsheetUrl}`, '', 'Service-desk assist', 'This is an automated message.');

  const subject = report
    ? `Service desk today: ${report.totals.open} open, ${report.totals.overdue} overdue, ${report.totals.critical} critical`
    : 'Service desk today: the report could not be read';
  return { subject: subject, body: lines.join('\n') };
}

function listTickets(tickets, formatDateTime) {
  if (tickets.length === 0) return ['- none'];
  const lines = tickets.slice(0, EMAIL_LIST_MAX).map((t) => {
    const deadline = t.slaDue ? `deadline ${formatDateTime(t.slaDue)}` : 'clock paused';
    return `- ${t.ticketId} (${PRIORITY_NAMES[t.priority] || t.priority}, ${t.group}, ${deadline}): ${t.title}`;
  });
  if (tickets.length > EMAIL_LIST_MAX) lines.push(`- and ${tickets.length - EMAIL_LIST_MAX} more in the spreadsheet`);
  return lines;
}
