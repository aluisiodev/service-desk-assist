# Service-desk assist

[![CI](https://github.com/aluisiodev/service-desk-assist/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aluisiodev/service-desk-assist/actions/workflows/ci.yml)

Open-source AI assistant for IT support that connects to your company's ticket system. The employee describes the problem in a chat; the agent checks their tickets, searches the help center, prepares tickets for them to confirm and calls an analyst when needed. The analyst follows everything in a console, with the reason behind every decision the agent made.

## Installing

**Just to see it**, with sample data and no AI (requires [Docker](https://docs.docker.com/get-docker/) with Compose 2.24 or newer):

```bash
git clone https://github.com/aluisiodev/service-desk-assist
cd service-desk-assist
docker compose up -d --build          # the first time takes a few minutes
```

**For your company**, answer a few questions before starting it (requires Node.js 22.13+ for the questions):

```bash
npm run setup                         # company, ticket system and AI → writes .env
docker compose up -d --build
docker compose exec app npm run doctor
```

`npm run doctor` tests the AI and the ticket system and says what to fix. Add an email (`npm run doctor -- person@company.com`) to check that person too. It only reads: no ticket is opened or changed.

No Node.js on the computer? Run the questions in Docker: `docker run --rm -it -v "${PWD}:/app" -w /app node:22-slim node scripts/setup.mjs`.

> **The default sign-in is a demo and accepts any password.** That is why Docker only opens the app to the computer it runs on (`127.0.0.1` in `docker-compose.yml`). Before using real data, turn on the [real sign-in](docs/sign-in.md), with the Google or Microsoft accounts people already have (OpenID Connect).
>
> **The free plan of Gemini is for made-up data only:** outside Europe, Google may use what is sent to it. [People's data](docs/privacy.md) says what is kept, what goes to the AI, how long it stays (`RETENTION_DAYS`) and what to do before real people use it.

Good to know:

- The databases live in the Docker volume `data` and survive updates. To update: `git pull` and `docker compose up -d --build`.
- An AI or a ticket system on the same computer is `http://host.docker.internal:PORT` for the app inside Docker, not `localhost`.
- To let colleagues on a private network try it, with made-up data, change `127.0.0.1:3000:3000` to `3000:3000` in `docker-compose.yml`.

### Your company's rules

All in `.env`, with no code changes: name, phone, time zone, support hours, days off and the deadline for each priority. For example:

```bash
BUSINESS_HOURS=8:30-17:30
BUSINESS_DAYS=mon-sat
HOLIDAYS=2026-12-25,2027-01-01
SLA_HIGH='2 business hours'
```

To apply a change, run `docker compose up -d` again (`docker compose restart` does not read `.env`) or restart `npm run dev`. The deadlines of open tickets are calculated again with the new rules. The screens are in English only for now.

## Running it for development

Requirement: **Node.js 22.13+**.

```bash
npm install
npm run setup                 # or: cp .env.example .env
npm run dev                   # starts the service desk (port 4010) and the app (port 3000)
```

Open http://localhost:3000 and sign in with an email from the sample data and **any password** (demo sign-in; for real accounts, see [docs/sign-in.md](docs/sign-in.md)):

| Who | Email | What to try |
|---|---|---|
| Ana Souza (employee) | ana.souza@example.com | "What is the status of my ticket?" → INC-20311 overdue → "Talk to an analyst" |
| Diego Ramos (employee) | diego.ramos@example.com | A ticket waiting for their reply (clock paused) |
| Rafael Lima (N2 analyst) | rafael.lima@example.com | Console: critical and overdue cases arrive at N2 |
| Juliana Costa (N1 analyst) | juliana.costa@example.com | Console: requests for an analyst and "agent not confident enough" arrive at N1 |

Without an AI key the app works in **basic mode** (rules, no AI). With a free Gemini key (`GOOGLE_GENERATIVE_AI_API_KEY`) and/or Groq key (`GROQ_API_KEY`) in `.env`, the AI agent takes over. The SQLite databases are created on the first run and **survive restarts**.

### Commands

| Command | What it does |
|---|---|
| `npm run setup` | Asks the questions and writes `.env` |
| `npm run doctor` | Checks the variables, the AI and the ticket system |
| `npm run dev` | Service desk + app in development mode |
| `npm run build` and `npm start` | Production build of the app, and running both services |
| `npm test` | Unit and integration tests (Vitest), with no network and no AI key |
| `npm run test:e2e` | End-to-end browser tests (Playwright). The first time: `npx playwright install chromium` |
| `npm run evals` | Evals of the agent's decisions against the real AI (every provider configured in `.env`), with an error rate: [how they work](docs/evals.md) |
| `npm run benchmark:workspace` | Measures the Google Workspace integration with simulated outages (after `npm run build`) and saves the result to `docs/benchmarks` |
| `npm run agent:smoke` | Talks to the real AI and shows every decision (manual inspection) |
| `npm run agent:models` | Lists the models your `.env` keys can use |
| `npm run typecheck` | Strict type checking in every package |
| `npm run format` | Formats the code (Prettier) |
| `npm run db:reset` | Recreates the service desk database with the sample data and empties the app database |
| `npm run usage` | How much the assistant is used, how fast it answers and the tokens it spends: [example](docs/operations.md#use-and-cost) |
| `npm run people-data` | Exports or deletes what the app keeps about one person: [how](docs/privacy.md#when-someone-asks-for-their-data) |
| `npm run db:backup` and `npm run db:restore` | Copy the databases to a folder, and put a copy back: [how](docs/operations.md#backup-and-restore) |

## Connecting your ticket system

The assistant is not tied to the sample service desk: `TICKET_SYSTEM` in `.env` chooses the system it is connected to, and the rules (privacy, duplicates, deadlines, no double tickets) stay the same for all of them.

- `builtin` (default): the sample service desk that comes with the project.
- `glpi`: [GLPI 10 or later](docs/glpi.md), with nothing to install there.
- `http`: your company's own system, through a small HTTP API with five kinds of request.

The [connection guide](docs/connectors.md) has the API, the settings and how to write a connector for another system.

## Tickets from Google Forms

Besides the chat, an employee can open a ticket through a Google form. A script (Apps Script) sends the response to this app's API, which decides the priority by rule, with no AI. The number, the reason and the deadline go back to the spreadsheet, and the person gets a confirmation email. Every morning, a scheduled robot sends again whatever was left pending, updates a dashboard in the spreadsheet and emails a summary to the analysts.

![Demo: the Google Forms response lands in the spreadsheet, becomes a critical ticket with a number and a deadline, and triggers a confirmation email](docs/demo-google-forms.gif)

Recorded on the deployed app, with sample data and shortened waits. The email address is hidden, and Google's own buttons and labels, which follow the account's language, were translated or left out.

**Measured with the ticket system failing on purpose** (5% chance of a 4 s outage per request): 100 out of 100 tickets were opened, half of them in up to 0.19 s and 95% in up to 4.26 s, because the integration waits for the outage to end and tries again. Sending all 100 again with the same keys created no duplicate. These are local numbers, with no internet latency: [method and full result](docs/benchmarks/workspace-2026-12-22.md).

Setup, permissions and decisions: [integrations/google-workspace](integrations/google-workspace/README.md).

## Deploying

`render.yaml` describes the deployment on Render (one web service runs both processes), and both databases live on Turso (libSQL).

The [operations guide](docs/operations.md) has the use and cost report, the health check (`/api/health`), what the logs say and how to follow one conversation in them, backup and restore, and how the database is updated between versions.

## Architecture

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

### Conversation states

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

## How the agent decides what to do

The agent is a **Mastra** `Agent` with 7 tools. The model chooses which ones to use; the tools apply the service desk rules in code:

| Tool | What it does | Rule applied in code |
|---|---|---|
| `list_tickets` / `get_ticket` | The employee's tickets, with the deadline | Privacy: the id comes from the session; someone else's ticket = "not found" |
| `search_help_center` | Relevant articles | — |
| `draft_ticket` | Builds the **draft** of a new ticket | Priority and deadline calculated by code from facts (impact, blocks work, workaround, commitment today, security incident); **refuses a duplicate** of an open ticket, unless the employee saw that ticket and said it is another problem; suggests reopening one resolved ≤ 7 days ago |
| `draft_ticket_update` | Draft to add information or reopen | Only adds to an open ticket; only reopens one resolved up to 7 days ago |
| `transfer_to_analyst` | Transfers with a summary of the case | N2 for critical, overdue and security incidents, N1 for the rest. "Critical" and "overdue" are checked against the facts and the tickets, so the AI cannot jump the queue by choosing a reason |
| `reply` | Final reply + decision record | Cards built only with data the tools returned; the text goes through the check below |

Flow of a message:

```
message ─▶ shortcut without AI? ──yes──▶ rules (asking for an analyst, "yes, open it", choosing a ticket)
                 │no
                 ▼
         Gemini ──failed──▶ Groq ──failed──▶ basic mode (rules)
                 │
                 ▼
   tools (service desk rules) ─▶ reply ─▶ post-reply rules ─▶ chat
```

**The AI never creates a ticket or comments on one.** It only builds drafts; what writes to the service desk is the code, when the employee clicks **Confirm** (or answers "yes, open it" right after the draft), using the conversation and the draft number as the idempotency key: a double click or a retry after an outage never duplicates it. If the app stops between the confirmation and the reply, it finishes the job by itself a few minutes after coming back. Duplicates are checked again at that moment: if a similar ticket was opened in the meantime, the employee sees it and decides. A handoff the AI requests can move a ticket to another support group.

**The text of the AI is checked before the employee reads it.** If it says that something was done and nothing was ("I opened your ticket", when there is only a draft), or gives a ticket number or a deadline that no tool, card or instruction gave, the reply goes back to the model once, with what is wrong. If it insists, those sentences are cut; if nothing is left, the next AI or basic mode answers. All of it shows up under "why?". The check uses patterns, in English and Portuguese, so an unusual wording can still get through.

Rules applied after the reply, even if the model forgets:

- a message with clear signs of a **security incident** (a password typed into a fake page, a stolen laptop, ransomware) → transfers to N2 with the deadline of critical cases and a safe first step for the employee. Basic mode does the same;
- a ticket shown as **overdue** → offers "Talk to an analyst";
- **confidence below 35%** with no other action → transfers to an analyst (reason "agent not confident enough");
- a confirmed **critical** ticket → transfers straight to N2. If an analyst already has the conversation, they keep it and only the ticket goes to N2.

### Visibility of the decisions

Every agent reply keeps a record (`trace`): what it understood, the intent, the actions taken (with details), the **tools called, in order**, the confidence, the reason, who answered, the time and the tokens. In the chat, the actions show up above the reply and the **"why?"** link opens the full record. In the console, the **Decisions** button opens the record of every reply in the conversation at once. Failures, provider switches and extra attempts at the legacy system show up there too.

### Fallback and basic mode

`LLM_PROVIDER` and `LLM_FALLBACK_PROVIDER` in `.env` set the order (default: Gemini → Groq; `custom` is [your own AI](#using-your-own-ai)). If a provider fails (quota, outage, invalid key, timeout, malformed response), the next one takes over and the switch shows up under "why?". With no key at all, or with both down, **basic mode** answers: rules that look up tickets, show deadlines, search the help center, add information to tickets and transfer to an analyst. It does not open tickets (without AI, they cannot be classified safely).

Failover only works if the failure is detected. That is why **a reply without a recorded decision never reaches the employee**: if the model writes text instead of calling `reply` and the decision cannot be read from that text, the turn is discarded (including any draft it built). A format error (that reply without a decision, or a call to a tool that does not exist, which Groq refuses with a 400) gets **one new attempt at the same provider**, because it is usually down to chance; if it happens again, the next in line answers. Quota, outage and timeout go straight to the next one. All the attempts together have one minute; then basic mode answers. Some models (gpt-oss on Groq, for example) sometimes write the decision as JSON or as "key: value" in the text; the code reads both formats and validates them with the same schema as the tool.

### Using your own AI

Any API in the OpenAI format works, with no code changes: a company gateway, OpenRouter, vLLM, Ollama and others. In `.env`:

```bash
LLM_PROVIDER=custom
LLM_FALLBACK_PROVIDER=none
LLM_CUSTOM_BASE_URL=https://ai.example.com/v1   # base address, without /chat/completions
LLM_CUSTOM_MODEL=model-name
LLM_CUSTOM_API_KEY=your-key                     # leave it empty if the server has no key
```

Restart the app: the log shows `[agent] who replies, in order: Custom AI (model-name) → …`. The model must support tool calling. Run `npm run evals -- custom` to see how it does before showing it to anyone. If the server refuses `tool_choice: "required"`, set `LLM_CUSTOM_TOOL_CHOICE=auto`.

The conversations go to the provider you choose, with names and descriptions of problems. Free plans may use that content to improve their products, so check the terms before using real data.

### Choice of model

- **Gemini Flash-Lite (Google) as the main one:** Google's models integrate well with other services and have a free plan, enough to try the project. It is also good at tool calling and fast (1 to 4 s per reply in the tests).
- **Groq (`openai/gpt-oss-120b`) as the backup:** also free, very fast and from another vendor, so an outage or a used-up quota at Google does not take support down. In the tests it was less reliable at tool calling; it is a best-effort fallback, protected by the validation described above.
- Both can be swapped in `.env` without touching the code (`npm run agent:models` shows what your key can see).

### Cost per conversation

- **Shortcuts without AI** for what is unambiguous: asking for an analyst, confirming/cancelling a draft, choosing a ticket from the list and adding information in the "INC-123: text" format, which prepares a draft to confirm. Thanks and goodbyes do not confirm a draft, and a question after the number ("INC-123: any news?") goes to the AI.
- **Short context:** lean instructions (the rules are in the code), the last 14 messages and compact tool responses.
- **Limits:** up to 8 steps per reply, low temperature, a token cap and a maximum time per reply.
- **Tokens recorded** on every reply (under "why?" and in the evals), to keep track of the cost.

### Usage limits

So that a published version does not use up the free AI quota, there are two limits, both in `.env` (0 turns them off):

- **`CHAT_RATE_LIMIT_PER_MINUTE` (default 10):** messages per minute per employee **to the assistant**. It works as a token bucket: 10 in a row fit and one token comes back every 6 s, so whoever goes over waits a few seconds at most ("Wait 6 seconds", HTTP 429 with `Retry-After`), not a minute. In the conversation with an analyst (or while waiting for one), which spends no AI, **there is no per-minute limit**: the employee writes at their own pace.
- **`AI_DAILY_CALL_LIMIT` (default 300):** AI replies per day in the whole app, counted in the database (they survive restarts; the day changes in São Paulo time). When it runs out, **the chat does not block**: it switches to basic mode and "why?" shows that the quota was reached. Rule-based shortcuts do not use the quota.

## Analyst console

- **Queue** with the filters **All**, **For you** (waiting for the analyst's group, N1 or N2), **With agent** and **Mine**. Each conversation shows its status ("Transferred", "Agent asked for help · confidence 41%", "With you", "Solved by the agent"…), the agent's summary and the deadline to reply (`SLA_CRITICAL` for a critical case or a possible security incident, `SLA_HANDOFF` for the rest: 1 hour and 2 business hours by default), which turns red when it is late. Those urgent ones come first, then the shortest deadline.
- Full **conversation**, with the **handoff summary** pinned at the top (reason, group, confidence, related ticket) and each agent reply with its decision record. Draft cards look the way the employee sees them, without their buttons.
- **Actions:** **Take** (the agent pauses and the employee is told), **reply**, **resolve a ticket**, **Hand back to agent** and **Close**. Only whoever took it can reply and resolve; for the other analysts, the conversation shows as "With Rafael Lima", with no actions.
- **Replies in the ticket:** with "Save as an update of", below the reply, it is also saved to the ticket in the analyst's name and counts as a support reply for the deadline. The ticket behind the handoff is already selected; the analyst can choose another open one. The box is off for every new reply, so "one moment, please" never makes an overdue ticket look on time. Each reply shows where it is: "Saved to INC-20311" or "Only in the chat", with **Save to a ticket** next to it for the one that was forgotten, even after the conversation is closed (the deadline then counts from the moment it is saved). If the ticket system fails, the employee gets the reply anyway, the analyst sees a warning and can save it again.
- **Resolve**, on each open ticket of the side panel: asks how it was solved, saves it to the ticket history and tells the employee in the chat. The button only shows up if the ticket system can do it (see [docs/connectors.md](docs/connectors.md)).
- **Side panel** with the employee and their tickets in the service desk (open first, with the deadline), highlighting the ticket behind the handoff.
- **Automatic updates:** the queue every 5 s, the open conversation every 3 s and the tickets every 30 s. The tab title shows how many conversations are waiting for the analyst's group.
- Works on a phone: queue and conversation on separate screens, with the tickets panel on top.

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
- **Real sign-in with OpenID Connect** (`SIGN_IN=oidc`): the provider says who the person is, and the directory of the ticket system decides whether they enter and if they are an employee or an analyst. The email only counts if the provider vouches for it. [Setup and rules](docs/sign-in.md).
- **Sessions in the database.** The cookie is `httpOnly` and `SameSite=Lax`, and the database stores only the token's hash. Without "keep me signed in", the session ends when the browser closes (and expires in 12 h). Routes that change state also check the origin of the request (CSRF protection).
- **Unstable legacy system on purpose.** Simulated outages of a few seconds (`CHAOS_*` in `.env`). The client retries with backoff and uses `Idempotency-Key` on writes, so a creation repeated after an outage does not duplicate the ticket. For systems without idempotency, the core keeps its own record of each write and looks for the ticket before trying again.
- **Deadlines in business hours** (Mon–Fri, 8:00 to 18:00, unless the company sets other hours); "critical" runs 24 hours because of the on-call team. The deadline restarts when an analyst updates the ticket (a comment or a new status; what is only said in the chat does not count), when it is reopened and when the employee answers a question from support. It pauses when the ticket is waiting for the employee.
- **Two SQLite databases (libSQL)**, one per service, as it would be with a real legacy system. SQLite is an embedded database: the database is a file, opened by the application itself, with no server to install. Each service creates the file and the tables on startup (`CREATE TABLE IF NOT EXISTS`, idempotent) and the service desk inserts the sample data if it is empty. In production, the same client talks to a remote libSQL (Turso), just by changing the URL.
- **Fail-fast configuration.** Variables are validated with zod on startup; in production, the app refuses to run with the development key.

## Quality

### How I ensured the quality of the agent's decisions

In three layers, from the cheapest to the most expensive:

1. **Rules in code, tested.** What can be calculated does not depend on the model: priority, deadline, duplicates, reopening, privacy, confirmation and mandatory handoff. If the model gets it wrong, the rule corrects or refuses it.
2. **Agent tests with a scripted model** (`apps/web/test/agent.test.ts`). Mastra, the tools and the service desk are the real ones; only the "brain" is simulated. They cover what the code does with every possible decision of the model, including the bad ones: a reply without a decision, JSON in the text, a provider error in the middle of the turn.
3. **Evals against the real AI** (`npm run evals`). 149 conversations with an expected result: 104 to work on the agent and 45 kept apart, to measure it. They include typos, vague requests, messages in Portuguese and attempts to get around the rules. The criteria look at the behavior (draft, handoff, tickets shown), and they also count how often the AI claims something with nothing behind it, whether or not the app caught it. The result is an error rate with its margin. What is measured, what is not and how to publish a result: [docs/evals.md](docs/evals.md).

### Eval results (2026-10-28, old version)

**These numbers do not describe the current version.** They come from the ten original cases, in Portuguese, before the project was translated. The 149 current cases have not been measured with a real AI yet.

| Provider | Score | Perfect cases | Time and tokens per reply | What failed |
|---|---|---|---|---|
| Gemini (`gemini-flash-lite-latest`), main | **44/44 (100%)** | 10/10 | 3.0 s · 6.2k tokens | — |
| Groq (`openai/gpt-oss-120b`), fallback | 30/44 (68%) | 7/10 | 26 s · 5.2k tokens | 2 cases with a malformed tool call even after the new attempt, and 1 timeout. In the 7 it answered, it decided correctly. |
| Groq (`qwen/qwen3.8-27b`), tested as an alternative | 14/44 (32%) | 3/10 | 18 s · 3.4k tokens | 8 replies with errors. Worse than gpt-oss: I kept gpt-oss as the fallback. |

In the first round Gemini scored 91%: the evals showed that it did not check the tickets when it was told about a problem (it missed the open INC-20311). One line in the instructions fixed it, and the next round confirmed it. That is what evals are for. In the app, when Groq fails, basic mode answers; it is a best-effort fallback.

### Tests

| What | How |
|---|---|
| Service desk rules | Unit tests with a fixed clock (`packages/domain/test`) |
| Ticket core and connectors | One set of tests that every connector must pass, plus lost answers, simultaneous confirmations and a system that ignores the filters |
| Service desk | Tests of the real API with a temporary database: privacy, duplicates, idempotency, reopening, outages |
| Conversations and console | States, message limit, handoff, take/reply/hand back/close, reply saved to the ticket (also with the system down), resolving a ticket, concurrency between analysts, queue (labels, filters, order) |
| Real sign-in | An imitation of a provider, over real HTTP: forged, expired, reused or someone else's answers, unverified emails, roles, access removed, and the demo sign-in not working as a way around it |
| Usage limits | Per-minute window, daily quota with day change and restart, switch to basic mode |
| Basic mode | Replies against the real service desk (no network), including with the system down |
| AI agent | **Simulated** model with a script: opening a ticket, duplicates, privacy, low confidence, critical case, confirmation by text, false claims sent back or cut, security incidents, Gemini → Groq → basic mode, reply without a decision discarded |
| Google Workspace | The Apps Script code (form and daily robot) runs in Node with imitations of the spreadsheet, the email and the API; the app routes run against the real service desk |
| Evals | `npm run evals`: 149 cases, against the AIs configured in `.env`. The cases themselves are tested without AI: an ideal agent must pass each one and a careless one must fail |
| Browser | `npm run test:e2e` (Playwright, production build): login and roles, chat, "why?", privacy, confirming a draft, reloading without losing the conversation, handoff with two people at the same time (employee and analyst), two analysts competing for the conversation, reply saved to a ticket and the ticket resolved, conversation with an analyst with no per-minute limit and with the counter paused, phone with no horizontal scrolling |

In numbers: **977 unit and integration tests** (`npm test`) and **21 browser tests** (`npm run test:e2e`). GitHub Actions runs all of them on every push, together with formatting and type checking, with no secrets and no AI keys.

The end-to-end tests run without AI (basic mode), on their own ports (3100 and 4110) and with temporary databases, so they give the same result on any machine. The AI's decisions are left to the agent tests and the evals.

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

## Contributing

Issues and pull requests are welcome: [how to set up, where things are and where to start](CONTRIBUTING.md).

## License

[MIT](LICENSE): use, change and share it, including in a company, keeping the copyright notice.
