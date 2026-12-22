/**
 * Chama a API do Service-desk assist, com até MAX_ATTEMPTS tentativas.
 * Repetir é seguro porque todo POST leva a mesma Idempotency-Key: se a primeira tentativa criou o
 * chamado e só a resposta se perdeu, a segunda recebe o mesmo chamado de volta.
 */
function postTicket_(config, payload, idempotencyKey) {
  return requestWithRetry_(`${config.url}/api/integrations/workspace/tickets`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    headers: { 'x-integration-key': config.key, 'Idempotency-Key': idempotencyKey },
    // Sem isto, o UrlFetchApp lança exceção em 4xx/5xx e perdemos a mensagem de erro da API.
    muteHttpExceptions: true,
  });
}

function requestWithRetry_(url, options) {
  let last;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const startedAt = Date.now();
    let retryAfter = null;
    try {
      const response = UrlFetchApp.fetch(url, options);
      last = { http: response.getResponseCode(), body: response.getContentText() };
      const headers = response.getHeaders();
      retryAfter = headers['Retry-After'] || headers['retry-after'] || null;
    } catch (err) {
      // Falha de rede, DNS ou tempo esgotado: não houve resposta HTTP.
      last = { http: 0, body: '' };
    }
    // Latência só desta tentativa, sem contar as esperas: é o número que vai para a aba Log.
    last.latencyMs = Date.now() - startedAt;
    last.attempts = attempt;
    if (!shouldRetry(last.http) || attempt === MAX_ATTEMPTS) return last;
    Utilities.sleep(retryDelayMs(attempt, retryAfter));
  }
  return last;
}
