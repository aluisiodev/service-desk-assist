/**
 * Settings read from the Script properties (Project Settings → Script properties).
 * They stay out of the code so that no secret goes into git.
 *
 *   SERVICE_DESK_URL           address of the published app, e.g. https://my-app.onrender.com
 *   WORKSPACE_INTEGRATION_KEY  the same value as the app's environment variable
 *   EMAIL_ALIASES              optional, for demos only: {"you@gmail.com":"ana.souza@example.com"}
 *   REPORT_RECIPIENTS          optional: who gets the daily summary, separated by commas
 *
 * The "_" at the end of a name is an Apps Script convention: the function disappears from the
 * editor's "Run" menu. Only the ones a person should run are left there (see Triggers.gs).
 */
function getConfig_() {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('SERVICE_DESK_URL') || '').trim().replace(/\/+$/, '');
  const key = (props.getProperty('WORKSPACE_INTEGRATION_KEY') || '').trim();

  // HTTPS only: the key travels in the header and must not go in clear text.
  if (!/^https:\/\/[^/]+/.test(url)) throw new Error('Set SERVICE_DESK_URL (starting with https://).');
  if (key.length < 32) throw new Error('Set WORKSPACE_INTEGRATION_KEY (at least 32 characters).');

  return {
    url: url,
    key: key,
    emailAliases: parseEmailAliases(props.getProperty('EMAIL_ALIASES')),
    reportRecipients: parseRecipients(props.getProperty('REPORT_RECIPIENTS')),
  };
}
