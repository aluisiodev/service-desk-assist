/**
 * Confirmation email. It uses MailApp instead of GmailApp on purpose: MailApp can only send, while
 * GmailApp would require permission to read the whole inbox of whoever installs it.
 */
function sendConfirmation_(to, result) {
  const message = buildConfirmationEmail(result, formatDateTime_(result.slaDue));
  MailApp.sendEmail({ to: to, subject: message.subject, body: message.body, name: 'Service-desk assist' });
}

/** Daily summary for the analysts. Several recipients go in the same message, separated by commas. */
function sendDailySummary_(recipients, message) {
  MailApp.sendEmail({
    to: recipients.join(','),
    subject: message.subject,
    body: message.body,
    name: 'Service-desk assist',
  });
}

/** ISO from the API → "22 Dec 2026 at 14:20", in São Paulo time. */
function formatDateTime_(iso) {
  return iso ? Utilities.formatDate(new Date(iso), 'America/Sao_Paulo', "d MMM yyyy 'at' HH:mm") : '';
}
