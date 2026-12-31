# Service-desk assist

[![CI](https://github.com/aluisiodev/service-desk-assist/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aluisiodev/service-desk-assist/actions/workflows/ci.yml)

Employees wait for IT just to learn the status of a ticket, and analysts keep asking the same first questions. Service-desk assist is an open-source chat in front of the ticket system you already have: it answers what it can, prepares tickets for the employee to confirm, and hands the rest to an analyst with a summary.

![The employee chat: an overdue ticket with its deadline, and an update waiting for the employee to confirm](docs/chat.png)

- **Nothing is written without a Confirm.** The AI only prepares drafts, and a double click or an outage never creates a second ticket.
- **The code decides, not the AI.** Priority, deadlines, duplicates and who can see each ticket are tested rules.
- **Every reply explains itself.** "why?" shows what was checked, the reason and who answered.
- **It keeps working without AI.** If the AI fails or there is no key, basic mode still finds tickets, searches the help center and calls an analyst. It does not open new tickets.

The analyst gets a queue, the reason for each handoff and the employee's tickets, and can reply, update a ticket or resolve it from the same screen ([more](docs/console.md)):

![The analyst console: the queue, the conversation with the handoff summary, and the tickets of the employee](docs/console.png)

Both screens show sample data in basic mode, without AI.

## Try it

With [Docker](https://docs.docker.com/get-docker/) (Compose 2.24 or newer), sample data and no AI key:

```bash
git clone https://github.com/aluisiodev/service-desk-assist
cd service-desk-assist
docker compose up -d --build          # the first time takes a few minutes
```

Or with Node.js 22.13+: `npm install`, `cp .env.example .env` and `npm run dev`.

Open http://localhost:3000 and sign in with one of these emails and **any password**:

| Who | Email | What to try |
|---|---|---|
| Ana Souza (employee) | ana.souza@example.com | "What is the status of INC-20311?", then "Talk to an analyst" |
| Diego Ramos (employee) | diego.ramos@example.com | A ticket waiting for their reply (clock paused) |
| Rafael Lima (N2 analyst) | rafael.lima@example.com | Critical and overdue cases arrive here |
| Juliana Costa (N1 analyst) | juliana.costa@example.com | The other requests for an analyst arrive here |

To turn on the AI agent, put a free Gemini key (`GOOGLE_GENERATIVE_AI_API_KEY`) in `.env` and start it again. Any API in the OpenAI format [works too](docs/agent.md#using-your-own-ai). A Groq key (`GROQ_API_KEY`) is optional, as a backup for when Gemini fails: on its own it is [not recommended](docs/agent.md#choice-of-model).

## Use it in your company

```bash
npm run setup                         # company, ticket system, sign-in and AI → writes .env
docker compose up -d --build
docker compose exec app npm run doctor   # tests the AI and the ticket system, without writing anything
```

No Node.js on the computer? Run the questions in Docker: `docker run --rm -it -v "${PWD}:/app" -w /app node:22-slim node scripts/setup.mjs`.

| `TICKET_SYSTEM` | Connects to |
|---|---|
| `builtin` (default) | A simulated service desk, to try the project |
| `glpi` | [GLPI 10 or later](docs/glpi.md), with nothing to install there |
| `http` | Any other system, through a [small HTTP API](docs/connectors.md) that you put in front of it |

> **Before using real data:**
>
> - Turn on the [real sign-in](docs/sign-in.md) (Google, Microsoft or another OpenID Connect provider). The default one is a demo that accepts any password, which is why Docker only opens the app to your own computer.
> - Do not use the free plan of Gemini: outside Europe, Google may use what is sent to it. [People's data](docs/privacy.md) says what is kept, what goes to the AI and for how long.

Tickets can also come from a [Google form](integrations/google-workspace/README.md), with a confirmation email and a daily summary for the analysts.

## How far it has been tested

1,289 unit and integration tests and 23 browser tests run on every push, without AI. The GLPI connector was tested on new installations of GLPI 10, 11 and 12, not yet on one in use by a company.

**In 45 test conversations kept apart, the agent made no wrong decision with Gemini (margin 0% to 7.9%) and 17 with Groq, the backup (37.8%; margin 25.1% to 52.4%).** Both with the same version of the agent, in December 2026, before its latest changes: [details](docs/evals.md#results).

**600 people with the chat open and 30 analysts at the same time** got 95% of the answers in up to 58 ms on one machine with 4 CPUs, without AI. The limit is around 800: [load test](docs/load-test.md).

Known limits: the assistant and the screens are in English and Portuguese only, the chat checks for news every few seconds instead of receiving it at once, and the console has no search or automatic assignment. [All the trade-offs](docs/architecture.md#trade-offs).

## Documentation

| To | Read |
|---|---|
| Set hours, deadlines and holidays, or find a command | [Settings and commands](docs/install.md) |
| Deploy, monitor, back up and update | [Operations](docs/operations.md) |
| Understand what the agent can do, its limits and its cost | [How the agent decides](docs/agent.md) |
| Find your way in the code | [Architecture](docs/architecture.md) |
| See what the tests cover | [Quality](docs/testing.md), [evals](docs/evals.md) and [load test](docs/load-test.md) |
| Change something | [Contributing](CONTRIBUTING.md) and the [changelog](CHANGELOG.md) |

## License

[MIT](LICENSE): use, change and share it, including in a company, keeping the copyright notice.
