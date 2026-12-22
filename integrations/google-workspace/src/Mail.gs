/**
 * E-mail de confirmação. Usa MailApp, e não GmailApp, de propósito: o MailApp só envia, enquanto o
 * GmailApp exigiria permissão para ler a caixa de entrada inteira de quem instala.
 */
function sendConfirmation_(to, result) {
  const message = buildConfirmationEmail(result, formatDeadline_(result.slaDue));
  MailApp.sendEmail({ to: to, subject: message.subject, body: message.body, name: 'Service-desk assist' });
}

/** ISO da API → "22/12/2026 às 14:20", no horário de São Paulo. */
function formatDeadline_(iso) {
  return iso ? Utilities.formatDate(new Date(iso), 'America/Sao_Paulo', "dd/MM/yyyy 'às' HH:mm") : '';
}
