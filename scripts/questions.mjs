/** The questions of `npm run setup`. Separate from the terminal, so the tests can answer them. */
import { randomBytes } from 'node:crypto';

/**
 * @typedef {object} Question
 * @property {string} text
 * @property {string} [fallback] Answer when the person just presses Enter.
 * @property {boolean} [optional] Accepts an empty answer.
 * @property {(answer: string) => string | null} [check] What is wrong with the answer, or null.
 *
 * @typedef {object} Terminal
 * @property {(q: Question) => Promise<string>} ask
 * @property {(text: string, options: { label: string, value: string }[], fallback: string) => Promise<string>} choose
 * @property {(text: string) => void} say
 */

/** @param {string} v */
const isUrl = (v) => (/^https?:\/\/[^\s/]+/.test(v) ? null : 'Use an address that starts with http:// or https://');
/** @param {string} v */
const isAiUrl = (v) =>
  /\/(chat\/completions|responses)\/*$/.test(v) ? 'Use the base address, without /chat/completions' : isUrl(v);
/** @param {string} v */
const isTimeZone = (v) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return null;
  } catch {
    return 'Use a name such as America/Sao_Paulo or Europe/Lisbon';
  }
};

/** Keys that came as examples in .env.example: a real installation needs its own. */
const EXAMPLE_KEYS = ['', 'change-this-local-key', 'dev-only-service-desk-key'];

const GOOGLE = 'https://accounts.google.com';

/**
 * @param {Terminal} t
 * @param {(name: string, fallback?: string) => string} known
 * @param {Record<string, string>} answers
 */
async function askSignIn(t, known, answers) {
  const issuer = known('OIDC_ISSUER', GOOGLE);
  const how = await t.choose(
    'How do people sign in? (docs/sign-in.md shows how to get the client ID and secret)',
    [
      { label: 'With their Google account', value: 'google' },
      { label: 'With another provider: Microsoft Entra ID, Okta, Keycloak… (OpenID Connect)', value: 'oidc' },
      { label: 'Demo, only for a test: any password is accepted', value: 'demo' },
    ],
    known('SIGN_IN') === 'demo' && known('ALLOW_DEMO_SIGN_IN') === 'true'
      ? 'demo'
      : issuer === GOOGLE
        ? 'google'
        : 'oidc',
  );
  answers['SIGN_IN'] = how === 'demo' ? 'demo' : 'oidc';
  answers['ALLOW_DEMO_SIGN_IN'] = String(how === 'demo');
  if (how === 'demo') {
    t.say('\n  Attention: the demo sign-in accepts any password, so anyone who opens the app can read a');
    t.say("  colleague's tickets. Do not connect real data on a network others can reach.");
    return;
  }
  answers['OIDC_ISSUER'] =
    how === 'google'
      ? GOOGLE
      : await t.ask({
          text: 'Address of the provider (issuer)',
          fallback: issuer === GOOGLE ? '' : issuer,
          check: isUrl,
        });
  answers['OIDC_CLIENT_ID'] = await t.ask({ text: 'Client ID', fallback: known('OIDC_CLIENT_ID') });
  answers['OIDC_CLIENT_SECRET'] = await t.ask({ text: 'Client secret', fallback: known('OIDC_CLIENT_SECRET') });
  const origin = await t.ask({
    text: 'Address people will open',
    fallback: known('APP_ORIGIN', 'http://localhost:3000'),
    check: (v) =>
      /^(https:\/\/[^\s/]+|http:\/\/localhost(:\d+)?)\/?$/.test(v)
        ? null
        : 'Use only the address, with https:// (http:// only for localhost)',
  });
  answers['APP_ORIGIN'] = origin.replace(/\/$/, '');
  t.say(`\n  In the provider, the redirect address must be: ${answers['APP_ORIGIN']}/api/auth/callback`);
}

/**
 * Asks everything and returns only the variables to change.
 * @param {Terminal} t
 * @param {Record<string, string>} current values already in .env
 * @returns {Promise<Record<string, string>>}
 */
export async function askEverything(t, current) {
  /** @type {Record<string, string>} */
  const answers = {};
  /** @param {string} name @param {string} [fallback] */
  const known = (name, fallback = '') => current[name] || fallback;

  t.say('\n1. Your company');
  answers['COMPANY_NAME'] = await t.ask({ text: 'Company name', fallback: known('COMPANY_NAME', 'Example Corp') });
  answers['SUPPORT_PHONE'] = await t.ask({
    text: 'Support phone or extension',
    fallback: known('SUPPORT_PHONE'),
    optional: true,
  });
  const language = await t.choose(
    'Language of the screens (each person can change it)',
    [
      { label: 'The one of the browser of each person', value: 'browser' },
      { label: 'English', value: 'en' },
      { label: 'Portuguese (Brazil)', value: 'pt' },
    ],
    known('DEFAULT_LANGUAGE', 'browser'),
  );
  answers['DEFAULT_LANGUAGE'] = language === 'browser' ? '' : language;
  answers['TIME_ZONE'] = await t.ask({
    text: 'Time zone, such as America/Sao_Paulo',
    fallback: known('TIME_ZONE', Intl.DateTimeFormat().resolvedOptions().timeZone),
    check: isTimeZone,
  });
  answers['BUSINESS_HOURS'] = await t.ask({
    text: 'Support hours',
    fallback: known('BUSINESS_HOURS', '8-18'),
    check: (v) =>
      /^\d{1,2}(:\d{2})? ?- ?\d{1,2}(:\d{2})?$/.test(v) ? null : 'Use opening and closing time, such as 8-18',
  });

  t.say('\n2. Ticket system');
  const system = await t.choose(
    'Where are the tickets?',
    [
      { label: 'Sample service desk, with made-up data (to try it out)', value: 'builtin' },
      { label: "My company's system, through an HTTP API (docs/connectors.md)", value: 'http' },
      { label: 'GLPI 10 or later (docs/glpi.md shows how to get the token)', value: 'glpi' },
    ],
    known('TICKET_SYSTEM', 'builtin'),
  );
  answers['TICKET_SYSTEM'] = system;
  if (system === 'http') {
    answers['TICKET_API_URL'] = await t.ask({
      text: 'Address of the API',
      fallback: known('TICKET_API_URL'),
      check: isUrl,
    });
    answers['TICKET_API_TOKEN'] = await t.ask({
      text: 'API token',
      fallback: known('TICKET_API_TOKEN'),
      optional: true,
    });
    answers['TICKET_NUMBER_PREFIXES'] = await t.ask({
      text: 'How ticket numbers start (SD- for SD-42, # for digits only)',
      fallback: known('TICKET_NUMBER_PREFIXES', '#'),
    });
    answers['TICKET_API_FEATURES'] = await t.ask({
      text: 'Optional features your API has (idempotency,history,reopen,transfer,resolve,articles)',
      fallback: known('TICKET_API_FEATURES'),
      optional: true,
    });
    await askSignIn(t, known, answers);
  } else if (system === 'glpi') {
    answers['GLPI_URL'] = await t.ask({
      text: 'Address of GLPI, as people open it in the browser',
      fallback: known('GLPI_URL'),
      check: isUrl,
    });
    answers['GLPI_USER_TOKEN'] = await t.ask({
      text: "API token of the assistant's account",
      fallback: known('GLPI_USER_TOKEN'),
    });
    answers['GLPI_APP_TOKEN'] = await t.ask({
      text: 'Application token, if the API client has one',
      fallback: known('GLPI_APP_TOKEN'),
      optional: true,
    });
    await askSignIn(t, known, answers);
  } else {
    // The simulated outages are for the project's own tests, not for someone meeting it.
    answers['CHAOS_FAILURE_RATE'] = '0';
  }
  if (EXAMPLE_KEYS.includes(known('SERVICE_DESK_API_KEY'))) {
    answers['SERVICE_DESK_API_KEY'] = randomBytes(24).toString('hex');
  }

  t.say('\n3. Artificial intelligence');
  // Groq got 17 of 45 cases wrong in the evals (docs/evals.md), so it is only offered as the main AI
  // to someone who already uses it that way.
  const usesGroq = known('LLM_PROVIDER') === 'groq';
  const ai = await t.choose(
    'Which AI answers the employees?',
    [
      { label: 'None for now: basic mode, with fixed rules', value: 'none' },
      { label: 'Google Gemini, recommended (key at https://aistudio.google.com)', value: 'google' },
      { label: "Another one, in the OpenAI format (the company's AI, OpenRouter, Ollama…)", value: 'custom' },
      ...(usesGroq ? [{ label: 'Groq, as today (not recommended: wrong in 17 of 45 test cases)', value: 'groq' }] : []),
    ],
    known('LLM_PROVIDER', 'none'),
  );
  answers['LLM_PROVIDER'] = ai;
  answers['LLM_FALLBACK_PROVIDER'] = 'none';
  const keyName = { google: 'GOOGLE_GENERATIVE_AI_API_KEY', groq: 'GROQ_API_KEY' }[ai];
  if (keyName) answers[keyName] = await t.ask({ text: 'Key', fallback: known(keyName) });
  if (ai === 'google') {
    const hadBackup = known('LLM_FALLBACK_PROVIDER') === 'groq' && known('GROQ_API_KEY') !== '';
    const backup = await t.choose(
      'And when Gemini fails or its quota runs out?',
      [
        { label: 'Basic mode, with fixed rules', value: 'none' },
        { label: 'Groq first, wrong in 17 of 45 test cases (key at https://console.groq.com)', value: 'groq' },
      ],
      hadBackup ? 'groq' : 'none',
    );
    answers['LLM_FALLBACK_PROVIDER'] = backup;
    if (backup === 'groq') {
      answers['GROQ_API_KEY'] = await t.ask({ text: 'Groq key', fallback: known('GROQ_API_KEY') });
    }
  }
  if (ai === 'custom') {
    answers['LLM_CUSTOM_BASE_URL'] = await t.ask({
      text: 'Base address (e.g. https://ai.example.com/v1)',
      fallback: known('LLM_CUSTOM_BASE_URL'),
      check: isAiUrl,
    });
    answers['LLM_CUSTOM_MODEL'] = await t.ask({ text: 'Model name', fallback: known('LLM_CUSTOM_MODEL') });
    answers['LLM_CUSTOM_API_KEY'] = await t.ask({
      text: 'Key, if it needs one',
      fallback: known('LLM_CUSTOM_API_KEY'),
      optional: true,
    });
  }
  if (ai !== 'none') {
    t.say('\n  The conversations, with names and problems, go to the AI you chose. Free plans may use them to improve');
    t.say("  their products: check the terms, and your company's rules, before using real data.");
  }
  return answers;
}
