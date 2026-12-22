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

/** One row per run: this is where the measured numbers come from (latency, failures). */
function appendLog_(entry) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let log = spreadsheet.getSheetByName(LOG_SHEET);
  if (!log) {
    log = spreadsheet.insertSheet(LOG_SHEET, spreadsheet.getSheets().length);
    log.appendRow(LOG_COLUMNS);
  }
  log.appendRow([
    new Date(),
    entry.key,
    entry.http,
    entry.latencyMs,
    entry.attempts,
    entry.status,
    asPlainText(entry.detail),
  ]);
}
