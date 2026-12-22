/**
 * Calls the Service-desk assist API, with up to MAX_ATTEMPTS attempts.
 * Repeating is safe because every POST carries the same Idempotency-Key: if the first attempt
 * created the ticket and only the response was lost, the second one gets the same ticket back.
 */
function postTicket_(config, payload, idempotencyKey) {
  return requestWithRetry_(`${config.url}/api/integrations/workspace/tickets`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    headers: { 'x-integration-key': config.key, 'Idempotency-Key': idempotencyKey },
    // Without this, UrlFetchApp throws on 4xx/5xx and we lose the error message from the API.
    muteHttpExceptions: true,
  });
}

/** Open, overdue and critical tickets of every employee, for the daily robot. */
function fetchReport_(config) {
  return requestWithRetry_(`${config.url}/api/integrations/workspace/report`, {
    method: 'get',
    headers: { 'x-integration-key': config.key },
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
      // Network failure, DNS or timeout: there was no HTTP response.
      last = { http: 0, body: '' };
    }
    // Latency of this attempt only, without the waits: this is the number that goes to the Log sheet.
    last.latencyMs = Date.now() - startedAt;
    last.attempts = attempt;
    if (!shouldRetry(last.http) || attempt === MAX_ATTEMPTS) return last;
    Utilities.sleep(retryDelayMs(attempt, retryAfter));
  }
  return last;
}
