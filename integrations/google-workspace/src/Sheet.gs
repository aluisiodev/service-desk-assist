/** Leitura e escrita na planilha. As colunas são achadas pelo cabeçalho, nunca pela posição. */

/** Colunas que o script acrescenta à direita das respostas do Forms. */
const RESULT_COLUMNS = {
  ticketId: 'Chamado',
  priority: 'Prioridade',
  reason: 'Motivo',
  deadline: 'Prazo',
  status: 'Status da integração',
  key: 'ID da resposta',
};

const LOG_SHEET = 'Log';
const LOG_COLUMNS = ['Data', 'ID da resposta', 'HTTP', 'Latência (ms)', 'Tentativas', 'Resultado', 'Detalhe'];

/** A aba que recebe as respostas do Forms (a única com um formulário vinculado). */
function findResponseSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheets()
    .find((s) => s.getFormUrl());
  if (!sheet) throw new Error('Nenhuma aba desta planilha está vinculada a um formulário.');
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

/** Linha da planilha como { cabeçalho: valor }. */
function readRow_(sheet, row) {
  const headers = headersOf_(sheet);
  const values = sheet.getRange(row, 1, 1, headers.length).getValues()[0];
  const record = {};
  headers.forEach((header, i) => {
    if (header) record[header] = values[i];
  });
  return record;
}

/** Grava só os campos informados, ex.: writeResult_(sheet, 5, { status: 'Pendente' }). */
function writeResult_(sheet, row, fields) {
  const headers = headersOf_(sheet);
  Object.keys(fields).forEach((field) => {
    const column = headers.indexOf(RESULT_COLUMNS[field]) + 1;
    if (column > 0) sheet.getRange(row, column).setValue(asPlainText(fields[field]));
  });
  // Grava já: se a execução for interrompida depois daqui, a chave e o status não se perdem.
  SpreadsheetApp.flush();
}

/** Uma linha por execução: é daqui que saem os números medidos (latência, falhas). */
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
