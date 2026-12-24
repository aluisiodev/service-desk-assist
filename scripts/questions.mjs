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
    t.say('\n  Attention: sign-in is still a demo and accepts any password, so anyone who opens the app');
    t.say("  can read a colleague's tickets. Do not connect real data on a network others can reach.");
    answers['ALLOW_DEMO_SIGN_IN'] = await t.choose(
      'Is this a test, with made-up data or on a private network?',
      [
        { label: 'No: the app will not start in production until there is a real sign-in', value: 'false' },
        { label: 'Yes, it is only a test', value: 'true' },
      ],
      'false',
    );
  } else {
    // The simulated outages are for the project's own tests, not for someone meeting it.
    answers['CHAOS_FAILURE_RATE'] = '0';
  }
  if (EXAMPLE_KEYS.includes(known('SERVICE_DESK_API_KEY'))) {
    answers['SERVICE_DESK_API_KEY'] = randomBytes(24).toString('hex');
  }

  t.say('\n3. Artificial intelligence');
  const ai = await t.choose(
    'Which AI answers the employees?',
    [
      { label: 'None for now: basic mode, with fixed rules', value: 'none' },
      { label: 'Google Gemini (key at https://aistudio.google.com)', value: 'google' },
      { label: 'Groq (key at https://console.groq.com)', value: 'groq' },
      { label: "Another one, in the OpenAI format (the company's AI, OpenRouter, Ollama…)", value: 'custom' },
    ],
    known('LLM_PROVIDER', 'none'),
  );
  answers['LLM_PROVIDER'] = ai;
  answers['LLM_FALLBACK_PROVIDER'] = 'none';
  const keyName = { google: 'GOOGLE_GENERATIVE_AI_API_KEY', groq: 'GROQ_API_KEY' }[ai];
  if (keyName) answers[keyName] = await t.ask({ text: 'Key', fallback: known(keyName) });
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
    t.say('\n  The conversations, with names and problems, go to this AI. Free plans may use them to improve');
    t.say("  their products: check the terms, and your company's rules, before using real data.");
  }
  return answers;
}
