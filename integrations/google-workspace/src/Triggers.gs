/**
 * Pontos de entrada. No menu "Executar" do editor aparecem três funções:
 *   installTriggers        rode uma vez, depois de preencher as Propriedades do script;
 *   reprocessLastResponse  reenvia a última resposta (prova que não abre um segundo chamado);
 *   onFormSubmit           quem chama é o Google, a cada resposta do Forms. Não rode à mão.
 */

/** Cria o gatilho por código, para a instalação ser igual em qualquer conta. Pode rodar de novo. */
function installTriggers() {
  getConfig_(); // falha cedo, com mensagem clara, se faltar alguma propriedade
  ensureResultColumns_(findResponseSheet_());

  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === 'onFormSubmit')
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onFormSubmit().create();
  console.log('Gatilho instalado: cada resposta do Forms agora abre um chamado.');
}

function onFormSubmit(e) {
  if (!e || !e.range) throw new Error('Esta função é chamada pelo gatilho. Para testar, use reprocessLastResponse.');
  processResponse_(e.range.getSheet(), e.range.getRow());
}

function reprocessLastResponse() {
  const sheet = findResponseSheet_();
  if (sheet.getLastRow() < 2) throw new Error('A planilha ainda não tem respostas.');
  processResponse_(sheet, sheet.getLastRow());
}

/** Uma resposta do Forms, do começo ao fim: chave → API → planilha → e-mail → log. */
function processResponse_(sheet, row) {
  ensureResultColumns_(sheet);
  const answers = readRow_(sheet, row);
  const alreadyOpened = answers[RESULT_COLUMNS.status] === STATUS.OPENED;
  const key = answers[RESULT_COLUMNS.key] || newIdempotencyKey_(answers);

  // Antes de chamar a API: se a execução cair no meio, a linha fica "Pendente" com a chave certa.
  if (!alreadyOpened) writeResult_(sheet, row, { key: key, status: STATUS.PENDING });

  const outcome = submit_(answers, key);
  const result = outcome.result;
  let detail = result.reason || '';

  // Um chamado já aberto não volta para "Pendente" só porque um reenvio falhou.
  if (!alreadyOpened || result.status === STATUS.OPENED) {
    writeResult_(sheet, row, {
      ticketId: result.ticketId,
      priority: result.priority,
      reason: result.reason,
      deadline: formatDeadline_(result.slaDue),
      status: result.status,
    });
  }

  if (result.status === STATUS.OPENED && !alreadyOpened) {
    try {
      // Vai para quem respondeu o Forms, mesmo que EMAIL_ALIASES troque o funcionário na API.
      sendConfirmation_(readEmail(answers), result);
    } catch (err) {
      detail = `Chamado aberto, mas o e-mail não foi enviado: ${err.message}`;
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
}

/** Nunca lança: qualquer problema vira um status que aparece na planilha. */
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

/** Mesma resposta → mesma chave, sempre. O hash evita mandar o e-mail da pessoa no cabeçalho. */
function newIdempotencyKey_(answers) {
  const source = responseFingerprint(SpreadsheetApp.getActiveSpreadsheet().getId(), answers);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, source, Utilities.Charset.UTF_8);
  const hex = digest.map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0')).join('');
  return `forms-${hex}`;
}
