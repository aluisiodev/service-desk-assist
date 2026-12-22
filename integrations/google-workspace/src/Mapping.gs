/**
 * PURE functions: they take data and return data, without calling any Google service.
 * That is why they also run in Node, and the tests (test/mapping.test.ts) need no Google account.
 */

/** Titles of the Forms questions. They become the column headers in the spreadsheet. */
const QUESTIONS = {
  type: 'What do you need?',
  category: 'Category',
  title: 'Title',
  description: 'Describe the problem or request',
  impact: 'Who is affected?',
  blocksWork: 'Does it stop you from working?',
  hasWorkaround: 'Is there a workaround in the meantime?',
  sameDayCommitment: 'Does a commitment today depend on it?',
};

const YES_NO = { Yes: true, No: false };

/** Text the person sees in Forms → value the API expects. The Forms options must be these. */
const OPTIONS = {
  type: { 'Report a problem': 'INC', 'Make a request': 'REQ' },
  category: {
    Access: 'access',
    'Network and VPN': 'network_vpn',
    Hardware: 'hardware',
    Software: 'software',
    Email: 'email',
    Other: 'other',
  },
  impact: {
    'Only me': 'individual',
    'My team': 'team',
    'The whole company': 'company',
    'Not sure': 'unknown',
  },
  blocksWork: YES_NO,
  hasWorkaround: YES_NO,
  sameDayCommitment: YES_NO,
};

/** What shows up in the "Integration status" column. */
const STATUS = {
  OPENED: 'Opened',
  DUPLICATE: 'Possible duplicate',
  /** The API refused the data: repeating does not help, someone has to look at it. */
  REJECTED: 'Rejected',
  /** Temporary or configuration failure: it can be tried again with the same key. */
  PENDING: 'Pending',
};

const PRIORITY_NAMES = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 4000;
const MAX_ATTEMPTS = 3;
/** Google stops any run at 6 minutes, so after 10 nobody else is working on the response. */
const MIN_AGE_MS = 10 * 60 * 1000;

/** Forms names the email column in the account's language ("Email Address", "Endereço de e-mail"…). */
function readEmail(answers) {
  const header = Object.keys(answers).find((h) => /^(endereço de e-?mail|e-?mail address|e-?mail)$/i.test(h.trim()));
  return header ? String(answers[header]).trim().toLowerCase() : '';
}

/** Same for the response date, which is always the first column. */
function readTimestamp(answers) {
  const value = answers[Object.keys(answers)[0]];
  // Does not use "instanceof Date": the spreadsheet can return dates created in another context.
  return value && typeof value.toISOString === 'function' ? value.toISOString() : String(value || '');
}

function readOption(answers, field) {
  const answer = String(answers[QUESTIONS[field]] === undefined ? '' : answers[QUESTIONS[field]]).trim();
  if (!Object.prototype.hasOwnProperty.call(OPTIONS[field], answer)) {
    throw new Error(`Answer outside the options for "${QUESTIONS[field]}": "${answer}".`);
  }
  return OPTIONS[field][answer];
}

/** Forms response ({ header: value }) → body of POST /api/integrations/workspace/tickets. */
function toTicketPayload(answers, emailAliases) {
  const email = readEmail(answers);
  if (!email) throw new Error('The response came without an email. Turn on email collection in Forms.');
  const text = (field, max) =>
    String(answers[QUESTIONS[field]] || '')
      .trim()
      .slice(0, max);
  return {
    email: (emailAliases || {})[email] || email,
    type: readOption(answers, 'type'),
    category: readOption(answers, 'category'),
    title: text('title', TITLE_MAX),
    description: text('description', DESCRIPTION_MAX),
    impact: readOption(answers, 'impact'),
    blocksWork: readOption(answers, 'blocksWork'),
    hasWorkaround: readOption(answers, 'hasWorkaround'),
    sameDayCommitment: readOption(answers, 'sameDayCommitment'),
  };
}

/**
 * What identifies ONE response. The spreadsheet trigger does not give the Forms response id, so we
 * use what does not change: spreadsheet + submission date and time + email. Its hash becomes the Idempotency-Key.
 */
function responseFingerprint(spreadsheetId, answers) {
  return [spreadsheetId, readTimestamp(answers), readEmail(answers)].join('|');
}

/** API response → what goes to the spreadsheet and to the email. */
function interpretApiResponse(http, bodyText) {
  let body = {};
  try {
    body = JSON.parse(bodyText) || {};
  } catch (err) {
    // HTML error page (app restarting, for example): falls into the "Pending" case.
  }
  const error = body.error || {};

  if (http === 201 && body.ticketId) {
    return {
      status: STATUS.OPENED,
      ticketId: body.ticketId,
      priority: PRIORITY_NAMES[body.priority] || body.priority,
      reason: body.reason,
      slaDue: body.slaDue || null,
      kbArticle: body.kbArticle || null,
    };
  }
  if (http === 409 && error.code === 'possible_duplicate') {
    return { status: STATUS.DUPLICATE, ticketId: error.ticketId || '', reason: error.message };
  }
  if (http === 400 || (http === 404 && error.code === 'employee_not_found')) {
    return { status: STATUS.REJECTED, reason: error.message || `The API refused the data (HTTP ${http}).` };
  }
  return { status: STATUS.PENDING, reason: `${error.message || 'Could not call the app.'} (${describeHttp(http)})` };
}

function describeHttp(http) {
  return http === 0 ? 'no response from the app' : `HTTP ${http}`;
}

/**
 * Should the daily robot send this response again? Yes if it is "Pending", or if it has no status at
 * all (the trigger did not run, e.g. Google's daily quota ran out). Recent ones are left alone:
 * onFormSubmit may still be working on them, and it would send a second confirmation email.
 */
function needsReprocessing(status, submittedAt, now) {
  if (status && status !== STATUS.PENDING) return false;
  const age = now.getTime() - new Date(submittedAt).getTime();
  // An empty or invalid date gives NaN, and the comparison is false: it is not a real response.
  return age > MIN_AGE_MS;
}

/** Worth repeating? Only temporary failures: no response (0), too many requests or a server error. */
function shouldRetry(http) {
  return http === 0 || http === 429 || http >= 500;
}

/** Wait before the next attempt: 2 s, 4 s… or what the server asks for in Retry-After (up to 30 s). */
function retryDelayMs(attempt, retryAfter) {
  const asked = Number(retryAfter) * 1000;
  return Math.min(30000, Math.max(2000 * Math.pow(2, attempt - 1), asked > 0 ? asked : 0));
}

function parseEmailAliases(json) {
  if (!json || !json.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error('EMAIL_ALIASES must be JSON, e.g. {"you@gmail.com":"ana.souza@example.com"}.');
  }
  const aliases = {};
  Object.keys(parsed).forEach((from) => {
    aliases[from.trim().toLowerCase()] = String(parsed[from]).trim().toLowerCase();
  });
  return aliases;
}

/** "a@x.com, b@x.com" → ['a@x.com', 'b@x.com']. Empty = the robot runs without sending the summary. */
function parseRecipients(text) {
  return String(text || '')
    .split(/[\s,;]+/)
    .filter((part) => part.includes('@'));
}

/** Text that starts with = + - @ would become a formula in the cell; the apostrophe keeps it as text. */
function asPlainText(value) {
  const text = String(value === null || value === undefined ? '' : value);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

/** Confirmation email: only number, priority and deadline. The person's description is not in the email. */
function buildConfirmationEmail(result, deadline) {
  const lines = [
    'Hello!',
    '',
    `We received your request and opened ticket ${result.ticketId}.`,
    '',
    `Priority: ${result.priority}. ${result.reason}`,
  ];
  if (deadline) lines.push(`An analyst will reply by ${deadline}.`);
  if (result.kbArticle) {
    lines.push('', `In the meantime, this article may help: ${result.kbArticle.title}`, result.kbArticle.body);
  }
  lines.push('', 'Service-desk assist', 'This is an automated message.');
  return { subject: `Ticket ${result.ticketId} opened`, body: lines.join('\n') };
}
