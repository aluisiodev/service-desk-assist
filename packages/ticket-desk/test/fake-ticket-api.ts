import type { HttpApiFeature } from '../src';

export const NOW = new Date('2026-10-27T10:00:00-03:00');
export const TOKEN = 'secret-token';

type Json = Record<string, unknown>;
const PEOPLE = [
  { id: 7, name: 'Maria Lopes', email: 'maria@acme.example', department: 'Sales' },
  { id: 8, name: 'Paulo Reis', email: 'paulo@acme.example' },
  { id: 9, name: 'Ivo Prado', email: 'ivo@acme.example', role: 'analyst' },
];

/** A company system with the HTTP API of docs/connectors.md: numeric ids and few fields. */
export function createFakeTicketApi(features: readonly HttpApiFeature[] = []) {
  const tickets = new Map<string, Json>();
  const events = new Map<string, Json[]>();
  const replies = new Map<string, Json>();
  const requests: { method: string; path: string; headers: Headers }[] = [];
  let next = 1000;
  /** The next write is done, but its answer never arrives. */
  let loseAnswer = false;
  let ignoresFilters = false;

  const json = (status: number, body: Json) => Response.json(body, { status });
  const missing = () => json(404, { error: { code: 'not_found', message: 'Not found.' } });

  function write(path: string, body: Json): Json | null {
    const at = NOW.toISOString();
    if (path === '/tickets') {
      const id = next++;
      // Only what a simple system keeps.
      const { title, description, priority, requesterId } = body;
      const ticket = {
        id,
        title,
        description,
        priority,
        requesterId: Number(requesterId),
        status: 'awaiting_analyst',
        createdAt: at,
      };
      tickets.set(String(id), ticket);
      events.set(String(id), []);
      return ticket;
    }
    const [, id = '', action = ''] = /^\/tickets\/([^/]+)\/(\w+)$/.exec(path) ?? [];
    const ticket = tickets.get(id);
    if (!ticket) return null;
    if (action === 'comments') events.get(id)!.push({ at, kind: 'comment', body: body['body'] });
    else if (action === 'reopen') Object.assign(ticket, { status: 'awaiting_analyst', resolvedAt: null });
    else if (action === 'transfer') {
      ticket['assignedGroup'] = body['group'];
      events.get(id)!.push({ at, kind: 'transferred', body: body['summary'] });
    } else if (action === 'resolve') {
      Object.assign(ticket, { status: 'resolved', resolvedAt: at });
      events.get(id)!.push({ at, kind: 'status_changed', body: body['note'] ?? null });
    } else return null;
    return ticket;
  }

  const fetchApi: typeof fetch = async (input, init) => {
    const request = new Request(input as URL, init);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api/, '');
    requests.push({ method: request.method, path, headers: request.headers });
    if (request.headers.get('authorization') !== `Bearer ${TOKEN}`) return json(401, {});

    if (request.method === 'POST') {
      const key = request.headers.get('idempotency-key');
      const stored = key ? replies.get(key) : undefined;
      const ticket = stored ?? write(path, (await request.json()) as Json);
      if (!ticket) return missing();
      if (key) replies.set(key, ticket);
      if (loseAnswer) {
        loseAnswer = false;
        throw new TypeError('connection lost');
      }
      return json(200, { ticket });
    }
    const q = url.searchParams;
    if (path === '/tickets') {
      const all = [...tickets.values()].reverse();
      const wanted = (t: Json) =>
        ignoresFilters ||
        ((!q.has('requesterId') || String(t['requesterId']) === q.get('requesterId')) &&
          (q.get('status') === 'all' ||
            (q.get('status') === 'open') === !['resolved', 'closed'].includes(String(t['status']))));
      return json(200, { tickets: all.filter(wanted) });
    }
    if (path === '/people') {
      const person = PEOPLE.find((p) => ignoresFilters || p.email === q.get('email'));
      return person ? json(200, { person }) : missing();
    }
    if (path === '/articles') {
      return json(200, { articles: [{ id: 1, title: 'Reset your password', body: 'Open the portal.' }] });
    }
    const [, kind, id = '', sub] = /^\/(\w+)\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
    if (kind === 'people') {
      const person = PEOPLE.find((p) => String(p.id) === id);
      return person ? json(200, { person }) : missing();
    }
    if (kind === 'tickets' && sub === 'events') return json(200, { events: events.get(id) ?? [] });
    const ticket = kind === 'tickets' && tickets.get(id);
    return ticket ? json(200, { ticket }) : missing();
  };

  return {
    options: {
      baseUrl: 'https://tickets.acme.example/api',
      token: TOKEN,
      numberPrefixes: ['#'],
      features,
      fetch: fetchApi,
      sleep: async () => {},
    },
    tickets,
    events,
    requests,
    loseNextAnswer: () => (loseAnswer = true),
    ignoreFilters: () => (ignoresFilters = true),
  };
}
