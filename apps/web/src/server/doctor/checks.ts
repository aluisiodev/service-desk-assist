import { WORKSPACE_ACTOR_ID } from '@sda/domain';
import { createMemoryOperationLog, createTicketDesk, ServiceDeskError } from '@sda/ticket-desk';
import { redirectUri, type OidcSettings } from '../auth/oidc';
import type { LlmProvider, LlmSettings } from '../agent/llm/providers';
import type { TicketSystem } from '../tickets/ticket-system';

/** What `npm run doctor` found. Every problem says what to do about it. */
export interface Finding {
  readonly status: 'ok' | 'warning' | 'problem';
  readonly text: string;
  readonly fix?: string;
}

const ok = (text: string): Finding => ({ status: 'ok', text });
const problem = (text: string, fix: string): Finding => ({ status: 'problem', text, fix });

// ─── AI ──────────────────────────────────────────────────────────────────────

interface AiTarget {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string | undefined;
  readonly toolChoice: 'required' | 'auto';
  /** Variables to look at when it fails. */
  readonly vars: { readonly key: string; readonly model: string; readonly url: string };
}

export type AiKeys = Readonly<Record<'google' | 'groq', string | undefined>>;

function aiTarget(provider: LlmProvider, s: LlmSettings, keys: AiKeys): AiTarget | null {
  // Google and Groq also answer in the OpenAI format, so one check serves everybody.
  switch (provider) {
    case 'google':
      return !s.hasGoogleKey
        ? null
        : {
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
            model: s.googleModel,
            apiKey: keys.google,
            toolChoice: 'required',
            vars: { key: 'GOOGLE_GENERATIVE_AI_API_KEY', model: 'LLM_GOOGLE_MODEL', url: '' },
          };
    case 'groq':
      return !s.hasGroqKey
        ? null
        : {
            baseUrl: 'https://api.groq.com/openai/v1',
            model: s.groqModel,
            apiKey: keys.groq,
            toolChoice: 'auto',
            vars: { key: 'GROQ_API_KEY', model: 'LLM_GROQ_MODEL', url: '' },
          };
    case 'custom':
      return !s.custom
        ? null
        : {
            ...s.custom,
            apiKey: s.custom.apiKey,
            vars: { key: 'LLM_CUSTOM_API_KEY', model: 'LLM_CUSTOM_MODEL', url: 'LLM_CUSTOM_BASE_URL' },
          };
  }
}

/** One short question that can only be answered with a tool, which is what the agent depends on. */
export async function checkAi(
  provider: LlmProvider,
  settings: LlmSettings,
  keys: AiKeys,
  doFetch: typeof fetch = fetch,
): Promise<Finding> {
  const target = aiTarget(provider, settings, keys);
  if (!target) {
    return { status: 'warning', text: `AI "${provider}" has no key, so it is not used.`, fix: 'Run npm run setup.' };
  }
  const { baseUrl, model, apiKey, toolChoice, vars } = target;
  const name = `AI "${provider}" (${model})`;
  const where = vars.url ? `Check ${vars.url}: ${baseUrl}` : 'Check the internet connection and the firewall.';
  let response: Response;
  try {
    response = await doFetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Call the ping tool now.' }],
        tools: [
          {
            type: 'function',
            function: { name: 'ping', description: 'Connection test', parameters: { type: 'object', properties: {} } },
          },
        ],
        tool_choice: toolChoice,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    const local = /\/\/(localhost|127\.0\.0\.1)\b/.test(baseUrl)
      ? ' Inside Docker, use host.docker.internal instead of localhost.'
      : '';
    const why = err instanceof Error && err.name === 'TimeoutError' ? 'took more than 30 s' : 'did not answer';
    return problem(`${name} ${why}.`, where + local);
  }
  // Google answers errors as a list with one item.
  const answer = [await response.json().catch(() => null)].flat()[0] as {
    choices?: { message?: { tool_calls?: unknown[] } }[];
    error?: { message?: string } | string;
  } | null;
  const error = typeof answer?.error === 'string' ? answer.error : answer?.error?.message;
  // …and refuses a wrong key with 400.
  const refusedKey = response.status === 400 && /api key/i.test(error ?? '');
  if (response.status === 401 || response.status === 403 || refusedKey) {
    return problem(`${name} refused the key (HTTP ${response.status}).`, `Check ${vars.key}.`);
  }
  if (response.status === 404) {
    return problem(
      `${name} was not found (HTTP 404).`,
      `Check ${[vars.model, vars.url].filter(Boolean).join(' and ')}.`,
    );
  }
  if (response.status === 429) {
    return problem(`${name} is over the usage limit (HTTP 429).`, 'Wait a little or check the plan of this key.');
  }
  if (!response.ok) {
    const hint =
      provider === 'custom' && toolChoice === 'required'
        ? ' If it does not accept tool_choice "required", set LLM_CUSTOM_TOOL_CHOICE=auto.'
        : '';
    return problem(
      `${name} answered HTTP ${response.status}${error ? `: ${error.slice(0, 200)}` : ''}.`,
      `Check ${vars.model}.${hint}`,
    );
  }
  if (!answer?.choices) return problem(`${name} did not answer in the OpenAI format.`, where);
  if (!answer.choices[0]?.message?.tool_calls?.length) {
    return problem(
      `${name} answered, but did not call the tool.`,
      `The assistant needs a model with tool calling. Try another one in ${vars.model}.`,
    );
  }
  return ok(`${name} answers and calls tools.`);
}

// ─── Sign-in ─────────────────────────────────────────────────────────────────

/** Finds the provider and shows it a made-up code: it refuses the code, but only after checking the client. */
export async function checkSignIn(settings: OidcSettings, doFetch: typeof fetch = fetch): Promise<Finding[]> {
  const name = `Sign-in (${settings.issuer})`;
  const get = { signal: AbortSignal.timeout(15_000) };
  let endpoint: string | undefined;
  try {
    const url = `${settings.issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
    const answer = (await (await doFetch(url, get)).json()) as { token_endpoint?: string } | null;
    endpoint = answer?.token_endpoint;
  } catch {
    // Same advice as an answer in another format.
  }
  if (!endpoint) return [problem(`${name} did not answer as an OpenID Connect provider.`, 'Check OIDC_ISSUER.')];

  const redirect = redirectUri(settings.origin);
  let error: string | undefined;
  try {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: 'service-desk-assist-check',
      redirect_uri: redirect,
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
    });
    const response = await doFetch(endpoint, { method: 'POST', body, ...get });
    error = ((await response.json()) as { error?: string } | null)?.error;
  } catch {
    // Not every provider answers this in the standard format; the first sign-in will tell.
  }
  if (error === 'invalid_client' || error === 'unauthorized_client') {
    return [problem(`${name} refused the client.`, 'Check OIDC_CLIENT_ID and OIDC_CLIENT_SECRET.')];
  }
  return [ok(`${name} answers. The redirect address registered there must be exactly: ${redirect}`)];
}

// ─── Ticket system ───────────────────────────────────────────────────────────

function explain(err: unknown, system: string): Finding {
  const e = err instanceof ServiceDeskError ? err : null;
  const text = `Ticket system: ${err instanceof Error ? err.message : String(err)}`;
  if (system === 'built-in service desk') {
    return e?.kind === 'unauthorized'
      ? problem(text, 'Restart the app: it and the service desk must use the same SERVICE_DESK_API_KEY.')
      : problem(text, 'The sample service desk is not running. Start it with npm run dev and try again.');
  }
  if (system === 'GLPI') {
    switch (e?.kind) {
      case 'unauthorized':
      case 'validation':
        return problem(
          text,
          'Check GLPI_USER_TOKEN and GLPI_APP_TOKEN, and in GLPI, Setup > General > API: turned on, with a client that accepts the address of this app. Steps in docs/glpi.md.',
        );
      case 'forbidden':
        return problem(text, 'Change the profile of the account in GLPI. See docs/glpi.md.');
      case 'not_found':
        return problem(text, 'Check GLPI_URL, GLPI_CATEGORIES and GLPI_GROUPS.');
      default:
        return problem(
          text,
          'Check GLPI_URL: the address people open in the browser. Inside Docker, this computer is host.docker.internal, not localhost.',
        );
    }
  }
  switch (e?.kind) {
    case 'unauthorized':
    case 'forbidden':
      return problem(text, 'Check TICKET_API_TOKEN.');
    case 'not_found':
      return problem(text, 'Check TICKET_API_URL: this route does not exist there. See docs/connectors.md.');
    case 'invalid_response':
      return problem(text, 'Your API answered in a different format. Compare it with docs/connectors.md.');
    default:
      return problem(
        text,
        'Check TICKET_API_URL and whether the system is on. Inside Docker, this computer is host.docker.internal, not localhost.',
      );
  }
}

/** Only reads: it never opens or changes a ticket. */
export async function checkTickets(system: TicketSystem, email?: string): Promise<Finding[]> {
  const desk = createTicketDesk({ ...system, operations: createMemoryOperationLog() });
  const findings: Finding[] = [];
  try {
    const all = await desk.forActor(WORKSPACE_ACTOR_ID).listTickets({ status: 'all' });
    findings.push(ok(`Ticket system (${desk.name}) answers: ${all.length} ticket(s) listed.`));
    const strange = all.find((t) => desk.numbers.find(desk.numbers.written(t.id)) !== t.id);
    if (strange) {
      findings.push(
        problem(
          `The chat would not recognize ticket number ${strange.id}.`,
          'Check TICKET_NUMBER_PREFIXES: it is how the numbers start, before the digits.',
        ),
      );
    }
    const person = await desk.findEmployeeByEmail(email ?? 'service-desk-assist-check@example.com');
    if (!email) {
      findings.push(ok('People directory answers. To check one person: npm run doctor -- person@company.com'));
    } else if (!person) {
      findings.push(problem(`Nobody found with the email ${email}.`, 'Check the email and the people route.'));
    } else {
      const own = await desk.forActor(person.id).listTickets({ status: 'all', requesterId: person.id });
      findings.push(ok(`${person.name} (${person.role}) can sign in and has ${own.length} ticket(s).`));
    }
  } catch (err) {
    findings.push(explain(err, system.connector.name));
  }
  return findings;
}
