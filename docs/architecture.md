# Architecture

```
apps/
  web/                  Next.js: login, employee chat, analyst console, /api routes.
    src/server/         Everything that runs only on the server:
      conversations/      conversation state and messages (app database)
      console/            analyst queue and actions
      agent/              who replies: Mastra agent (llm/), fallback and basic mode (rules)
      drafts/             ticket drafts waiting for confirmation
      integrations/       routes called by Google Apps Script
      auth/ · limits/     sessions · usage limits
    evals/              cases with an expected result for the agent's decisions
packages/
  domain/               Pure, tested rules: deadlines in business hours, priority,
                        duplicates, reopening and the conversation state machine.
  ticket-desk/          The ticket core: the rules every system gets, the connector contract
                        and its shared tests, and the HTTP API connector.
  service-desk-client/  Client and connector for the built-in service desk.
services/
  service-desk/         Simulated "legacy system" (Hono + SQLite), separate from the agent.
integrations/
  google-workspace/     Google Forms → ticket, and the daily robot (Apps Script).
scripts/                npm run setup: the questions that write .env.
e2e/                    Browser tests (Playwright).
```

```
Browser ──▶ apps/web (Next.js) ──▶ ConversationService ──▶ AgentResponder ──▶ ticket core ──▶ connector ──▶ ticket system
  (chat and console)       │                │                (AI or basic mode)
                           │                └── ConsoleService (queue, take, reply…)
                           └── app database (sessions, conversations, messages, drafts)
```

Principle: **the LLM understands the conversation; the code decides the rules.** Deadlines, priority, privacy, duplicates and conversation states are deterministic, tested code. That makes the decisions explainable, consistent and cheap.

## Conversation states

```
agent ──transfer──▶ waiting for an analyst ──take──▶ with an analyst
  ▲                         │                              │
  └─────── hand back ───────┴───────── hand back ──────────┘
any open state ──close──▶ closed
```

- While the conversation is **waiting** or **with an analyst**, the agent does not reply, not even with an answer it was already preparing. The employee's messages are saved for the support team.
- Only the analyst who took the conversation can reply, hand it back or close it. Two analysts cannot take the same conversation: state changes use **optimistic concurrency control** (`version`), and the second one is told that another analyst already took it.
- **Limit of 30 messages with the assistant** per session (the ones that spend AI). Messages to the analyst do not count: with the team, the counter is paused on screen ("12/30 with the assistant · paused while an analyst helps you") and resumes if the conversation goes back to the assistant. Nobody has to start over in the middle of a support conversation. At 30, the chat warns; the next message goes to an analyst (reason "session message limit"), without blocking. "New conversation" resets the counter.
- Coming back another day, the employee continues the conversation that was open. If the analyst closes it while the chat is open, the employee sees the notice and the button to start another one.

## Ticket service (`services/service-desk`)

| Method | Route | Description |
|---|---|---|
| GET | `/tickets?status=open\|closed\|all` | The employee's tickets, with the calculated deadline (an analyst can filter by `requesterId`) |
| GET | `/tickets/similar?text=&category=` | Candidates for duplicate (open) and for reopening (resolved ≤ 7 days ago) |
| GET | `/tickets/:id` · `/tickets/:id/events` | Detail and history |
| POST | `/tickets` | Opens a ticket (refuses a nearly identical duplicate with `409 possible_duplicate`) |
| POST | `/tickets/:id/comments` | Adds information to an open ticket |
| POST | `/tickets/:id/reopen` | Reopens (only up to 7 days after it was resolved) |
| POST | `/tickets/:id/transfer` | Forwards to N1/N2 with a summary of the case |
| POST | `/tickets/:id/status` | Changes the status (analysts only) |
| GET | `/kb/search?q=` · `/kb/articles/:id` | Help center |
| GET | `/employees/lookup?email=` · `/employees/:id` | Login and profile |

Headers: `x-api-key` (service key), `x-actor-id` (employee in the session), `x-actor-via: agent` (action taken by Service-desk assist on their behalf) and `Idempotency-Key` (on POSTs).

## Decisions

- **Privacy on the server, not in the prompt.** The employee's id comes from the session, never from the LLM. The service desk answers `404` (not `403`) for someone else's ticket, so it does not reveal that the number exists. The console routes require the analyst role.
- **Real sign-in with OpenID Connect** (`SIGN_IN=oidc`): the provider says who the person is, and the directory of the ticket system decides whether they enter and if they are an employee or an analyst. The email only counts if the provider vouches for it. [Setup and rules](sign-in.md).
- **Sessions in the database.** The cookie is `httpOnly` and `SameSite=Lax`, and the database stores only the token's hash. Without "keep me signed in", the session ends when the browser closes (and expires in 12 h). Routes that change state also check the origin of the request (CSRF protection).
- **Unstable legacy system on purpose.** Simulated outages of a few seconds (`CHAOS_*` in `.env`). The client retries with backoff and uses `Idempotency-Key` on writes, so a creation repeated after an outage does not duplicate the ticket. For systems without idempotency, the core keeps its own record of each write and looks for the ticket before trying again.
- **Deadlines in business hours** (Mon–Fri, 8:00 to 18:00, unless the company sets other hours); "critical" runs 24 hours because of the on-call team. The deadline restarts when an analyst updates the ticket (a comment or a new status; what is only said in the chat does not count), when it is reopened and when the employee answers a question from support. It pauses when the ticket is waiting for the employee.
- **Two SQLite databases (libSQL)**, one per service, as it would be with a real legacy system. SQLite is an embedded database: the database is a file, opened by the application itself, with no server to install. Each service creates the file and the tables on startup (`CREATE TABLE IF NOT EXISTS`, idempotent) and the service desk inserts the sample data if it is empty. In production, the same client talks to a remote libSQL (Turso), just by changing the URL.
- **Fail-fast configuration.** Variables are validated with zod on startup; in production, the app refuses to run with the development key.

## Trade-offs

- **Polling instead of WebSocket/SSE.** The chat looks for news every 3 s with an analyst in the conversation and every 8 s with the agent; the console, every 3 to 5 s. It is simple, works on any hosting (including serverless) and is enough for a small or medium team.
- **Streaming the actions, not the text.** The agent's actions show up in real time; the final text arrives whole, because it comes from the `reply` tool, which also carries the decision. That avoids an extra AI step just to record the decision.
- **Discarding a reply without a decision** makes the fallback more conservative: sometimes Groq had a reasonable answer in free text and the employee gets basic mode. I preferred predictability and a "why?" that is always filled in.
- **History in our database, not in Mastra's memory.** A single source of truth for the chat, the console and the agent, with control over what goes to the model.
- **Search and duplicates by term overlap**, not embeddings. For 9 articles it does the job, is instant and costs nothing; very different paraphrases can slip through (the agent also checks the open tickets before opening one).
- **Holidays are a list in `.env`** (`HOLIDAYS`), which someone has to update every year.
- **The demo sign-in is still the default**, so that anyone can try the project without registering an app at a provider. It does not check the password; a real ticket system refuses to start with it in production.
- **People are matched by email**, because that is what ticket systems know. Someone whose email changes needs it changed in the ticket system too.
- **Per-minute limit in memory.** Enough for one process; with several instances, it would go to Redis. The daily quota is already in the database.
- **The chat is not a mirror of the ticket.** Only the replies that the analyst saves as an update go to the ticket; the others, and what the employee writes to the analyst, stay in the conversation, and what is written directly in the ticket system does not appear in the chat.
- **Console without automatic assignment.** The analyst chooses from the queue; there is no load balancing and no skill-based queue.
- **Evals with criteria for behavior, not text.** They do not measure the tone or clarity of the message; that would take human evaluation or an LLM judge.
