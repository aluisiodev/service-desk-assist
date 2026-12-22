/** Reading from and writing to the spreadsheet. Columns are found by their header, never by position. */

/** Columns the script adds to the right of the Forms responses. */
const RESULT_COLUMNS = {
  ticketId: 'Ticket',
  priority: 'Priority',
  reason: 'Reason',
  deadline: 'Deadline',
  status: 'Integration status',
  key: 'Response ID',
};

const LOG_SHEET = 'Log';
const LOG_COLUMNS = ['Date', 'Response ID', 'HTTP', 'Latency (ms)', 'Attempts', 'Result', 'Detail'];

const DASHBOARD_SHEET = 'Dashboard';
const ROBOT_LOG_SHEET = 'Robot log';
const ROBOT_LOG_COLUMNS = [
  'Start',
  'End',
  'Duration (s)',
  'Sent again',
  'Opened',
  'Still pending',
  'Open tickets',
  'Summary sent to',
  'Errors',
];

/** The sheet that receives the Forms responses (the only one with a linked form). */
function findResponseSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheets()
    .find((s) => s.getFormUrl());
  if (!sheet) throw new Error('No sheet in this spreadsheet is linked to a form.');
  return sheet;
}

function headersOf_(sheet) {
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
}

function ensureResultColumns_(sheet) {
  const headers = headersOf_(sheet);
  const missing = Object.values(RESULT_COLUMNS).filter((name) => !headers.includes(name));
  if (missing.length === 0) return;
  const first = sheet.getLastColumn() + 1;
  const lacking = first + missing.length - 1 - sheet.getMaxColumns();
  if (lacking > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), lacking);
  sheet.getRange(1, first, 1, missing.length).setValues([missing]);
}

/** Spreadsheet row as { header: value }. */
function readRow_(sheet, row) {
  const headers = headersOf_(sheet);
  const values = sheet.getRange(row, 1, 1, headers.length).getValues()[0];
  const record = {};
  headers.forEach((header, i) => {
    if (header) record[header] = values[i];
  });
  return record;
}

/** Writes only the given fields, e.g. writeResult_(sheet, 5, { status: 'Pending' }). */
function writeResult_(sheet, row, fields) {
  const headers = headersOf_(sheet);
  Object.keys(fields).forEach((field) => {
    const column = headers.indexOf(RESULT_COLUMNS[field]) + 1;
    if (column > 0) sheet.getRange(row, column).setValue(asPlainText(fields[field]));
  });
  // Write now: if the run is interrupted after this point, the key and the status are not lost.
  SpreadsheetApp.flush();
}

/** Finds the sheet by name or creates it at the end, with the header row (if there is one). */
function getOrCreateSheet_(name, header) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const existing = spreadsheet.getSheetByName(name);
  if (existing) return existing;
  const sheet = spreadsheet.insertSheet(name, spreadsheet.getSheets().length);
  if (header) sheet.appendRow(header);
  return sheet;
}

/** One row per response sent: this is where the measured numbers come from (latency, failures). */
function appendLog_(entry) {
  getOrCreateSheet_(LOG_SHEET, LOG_COLUMNS).appendRow([
    new Date(),
    entry.key,
    entry.http,
    entry.latencyMs,
    entry.attempts,
    entry.status,
    asPlainText(entry.detail),
  ]);
}

/** One row per run of the daily robot. */
function appendRobotLog_(run, startedAt, finishedAt) {
  getOrCreateSheet_(ROBOT_LOG_SHEET, ROBOT_LOG_COLUMNS).appendRow([
    startedAt,
    finishedAt,
    Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000),
    run.resent,
    run.opened,
    run.pending,
    run.openTickets,
    run.emailsTo,
    asPlainText(run.errors.join(' | ')),
  ]);
}

/** Rewrites the whole Dashboard sheet: it always shows the last report, never a mix of two days. */
function writeDashboard_(report) {
  const sheet = getOrCreateSheet_(DASHBOARD_SHEET);
  const rows = buildDashboard(report, formatDateTime_);
  sheet.clear();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  sheet.getRange(DASHBOARD_TABLE_ROW, 1, 1, rows[0].length).setFontWeight('bold').setBackground('#e8eaed');

  // Conditional formatting, and not a fixed color: it stays right if someone sorts or filters the table.
  const highlight = (text, column, color) =>
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo(text)
      .setBackground(color)
      .setRanges([sheet.getRange(DASHBOARD_TABLE_ROW + 1, column, Math.max(1, report.open.length), 1)])
      .build();
  sheet.setConditionalFormatRules([
    highlight(PRIORITY_NAMES.critical, DASHBOARD_COLUMNS.indexOf('Priority') + 1, '#fce8b2'),
    highlight(SITUATION.OVERDUE, DASHBOARD_COLUMNS.indexOf('Situation') + 1, '#f4c7c3'),
  ]);
}
