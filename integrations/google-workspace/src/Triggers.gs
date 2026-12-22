/**
 * Entry points. The editor's "Run" menu shows four functions:
 *   installTriggers        run it once, after filling in the Script properties;
 *   reprocessLastResponse  sends the last response again (proves it does not open a second ticket);
 *   runDailyRobot          called by Google every morning (Robot.gs). It can also be run by hand;
 *   onFormSubmit           called by Google on every Forms response. Do not run it by hand.
 */

/** Creates the triggers from code, so the setup is the same in any account. Safe to run again. */
function installTriggers() {
  getConfig_(); // fails early, with a clear message, if a property is missing
  ensureResultColumns_(findResponseSheet_());

  ScriptApp.getProjectTriggers()
    .filter((trigger) => ['onFormSubmit', 'runDailyRobot'].includes(trigger.getHandlerFunction()))
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onFormSubmit().create();
  // Google picks the minute: "at 8" means some time between 8:00 and 9:00.
  ScriptApp.newTrigger('runDailyRobot').timeBased().everyDays(1).atHour(8).inTimezone('America/Sao_Paulo').create();
  console.log('Triggers installed: every Forms response opens a ticket, and the robot runs every day between 8 and 9.');
}

function onFormSubmit(e) {
  if (!e || !e.range) throw new Error('This function is called by the trigger. To test, use reprocessLastResponse.');
  processResponse_(e.range.getSheet(), e.range.getRow());
}

function reprocessLastResponse() {
  const sheet = findResponseSheet_();
  if (sheet.getLastRow() < 2) throw new Error('The spreadsheet has no responses yet.');
  processResponse_(sheet, sheet.getLastRow());
}

/** One Forms response, from start to finish: key → API → spreadsheet → email → log. Returns the status. */
function processResponse_(sheet, row) {
  ensureResultColumns_(sheet);
  const answers = readRow_(sheet, row);
  const alreadyOpened = answers[RESULT_COLUMNS.status] === STATUS.OPENED;
  const key = answers[RESULT_COLUMNS.key] || newIdempotencyKey_(answers);

  // Before calling the API: if the run stops halfway, the row stays "Pending" with the right key.
  if (!alreadyOpened) writeResult_(sheet, row, { key: key, status: STATUS.PENDING });

  const outcome = submit_(answers, key);
  const result = outcome.result;
  let detail = result.reason || '';

  // A ticket that is already open does not go back to "Pending" just because a resend failed.
  if (!alreadyOpened || result.status === STATUS.OPENED) {
    writeResult_(sheet, row, {
      ticketId: result.ticketId,
      priority: result.priority,
      reason: result.reason,
      deadline: formatDateTime_(result.slaDue),
      status: result.status,
    });
  }

  if (result.status === STATUS.OPENED && !alreadyOpened) {
    try {
      // Goes to whoever answered the form, even if EMAIL_ALIASES swaps the employee in the API.
      sendConfirmation_(readEmail(answers), result);
    } catch (err) {
      detail = `Ticket opened, but the email was not sent: ${err.message}`;
    }
  }

  appendLog_({
    key: key,
    http: outcome.http,
    latencyMs: outcome.latencyMs,
    attempts: outcome.attempts,
    status: result.status,
    detail: detail,
  });
  return result.status;
}

/** Never throws: any problem becomes a status that shows up in the spreadsheet. */
function submit_(answers, key) {
  const none = { http: '', latencyMs: '', attempts: 0 };
  let config;
  try {
    config = getConfig_();
  } catch (err) {
    return Object.assign(none, { result: { status: STATUS.PENDING, reason: err.message } });
  }
  let payload;
  try {
    payload = toTicketPayload(answers, config.emailAliases);
  } catch (err) {
    return Object.assign(none, { result: { status: STATUS.REJECTED, reason: err.message } });
  }
  const response = postTicket_(config, payload, key);
  return Object.assign(response, { result: interpretApiResponse(response.http, response.body) });
}

/** Same response → same key, always. The hash avoids sending the person's email in the header. */
function newIdempotencyKey_(answers) {
  const source = responseFingerprint(SpreadsheetApp.getActiveSpreadsheet().getId(), answers);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, source, Utilities.Charset.UTF_8);
  const hex = digest.map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0')).join('');
  return `forms-${hex}`;
}
