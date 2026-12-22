/**
 * Daily robot: a scheduled automation that runs every morning (installTriggers creates the trigger).
 *   1. sends again the responses that were left "Pending" (the app was down, for example);
 *   2. reads the open tickets from the app and rewrites the Dashboard sheet;
 *   3. emails the summary to the analysts in REPORT_RECIPIENTS;
 *   4. writes one row to the "Robot log" sheet.
 */

/**
 * Google stops a run at 6 minutes. If the app is down, each response can take more than a minute of
 * attempts, so after 2 minutes the robot starts no other one: the rest is left for the next run,
 * and there is still time for the report and the email.
 */
const RESEND_BUDGET_MS = 2 * 60 * 1000;

function runDailyRobot() {
  // Two runs at the same time (the scheduled one and one started by hand) would send everything twice.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log('Another run of the robot is in progress. Nothing to do.');
    return;
  }

  const startedAt = new Date();
  const run = { resent: 0, opened: 0, pending: 0, openTickets: '', emailsTo: '', errors: [] };
  let report = null;
  // Each step has its own error handling: a failure in one does not stop the next ones.
  const step = (name, action) => {
    try {
      action();
    } catch (err) {
      run.errors.push(`${name}: ${err.message}`);
    }
  };

  try {
    step('Resend', () => resendPending_(run));
    step('Report', () => {
      const response = fetchReport_(getConfig_());
      report = parseReport(response.http, response.body);
      run.openTickets = report.totals.open;
    });
    step('Dashboard', () => {
      if (report) writeDashboard_(report);
    });
    step('Email', () => {
      const recipients = getConfig_().reportRecipients;
      if (recipients.length === 0) return;
      const url = SpreadsheetApp.getActiveSpreadsheet().getUrl();
      sendDailySummary_(recipients, buildDailySummary(report, run, url, formatDateTime_));
      run.emailsTo = recipients.length;
    });
    appendRobotLog_(run, startedAt, new Date());
  } finally {
    lock.releaseLock();
  }

  // Everything that could be done was done. The error makes Google mark the run as failed and warn the owner.
  if (run.errors.length > 0) throw new Error(run.errors.join(' | '));
}

/** Sends the unfinished responses again, oldest first. The Idempotency-Key prevents a second ticket. */
function resendPending_(run) {
  const sheet = findResponseSheet_();
  ensureResultColumns_(sheet);
  const startedAt = Date.now();
  for (let row = 2; row <= sheet.getLastRow(); row++) {
    const answers = readRow_(sheet, row);
    if (!needsReprocessing(answers[RESULT_COLUMNS.status], readTimestamp(answers), new Date())) continue;
    if (Date.now() - startedAt > RESEND_BUDGET_MS) {
      run.pending++;
      continue;
    }
    run.resent++;
    const status = processResponse_(sheet, row);
    if (status === STATUS.OPENED) run.opened++;
    if (status === STATUS.PENDING) run.pending++;
  }
}
