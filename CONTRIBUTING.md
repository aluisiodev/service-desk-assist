# Contributing

Bug reports, questions and pull requests are welcome, in English or Portuguese. For anything bigger than a fix, open an issue first, so nobody works on something that does not fit.

**Found a security problem?** Do not put the details in a public issue. Open one that only says you found it, and I will get in touch.

## Setting up

You need Node.js 22.13 or newer. No Docker, no AI key and no account anywhere:

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000 with one of the [sample people](README.md#try-it). Without an AI key, basic mode answers. To work on the agent, add a free key to `.env`. The other commands are in [Settings and commands](docs/install.md#commands).

## Before a pull request

```bash
npm run format
npm run typecheck
npm test
npm run test:e2e        # if you changed a screen; the first time: npx playwright install chromium
```

GitHub runs the same checks, without any key. A fix comes with a test that fails without it. If people who use the project will notice the change, add a line to `CHANGELOG.md`.

## Where things are

The [architecture](docs/architecture.md) has the map. The most common changes:

| To change | Look at | And |
| --- | --- | --- |
| A rule: priority, deadline, duplicates, reopening | `packages/domain` | No network, no database and no AI there |
| What the agent can do | `apps/web/src/server/agent/llm/tools.ts` | A test with the scripted model in `apps/web/test/agent.test.ts`, and the [evals](docs/evals.md) |
| What the agent is told | `apps/web/src/server/agent/llm/instructions.ts` | The evals before and after. Put both results in the pull request |
| A connector for another system | `packages/ticket-desk`, with [this guide](docs/connectors.md#writing-a-connector) | It has to pass the shared contract tests |
| A text of a screen | `t('English sentence')` in the component | Its Portuguese in `apps/web/src/lib/i18n/pt.ts`. Notices and errors of the server stay in English there and are translated on the screen, and so are the fixed sentences of the assistant (`pt-assistant.ts`) |
| The database of the app | `apps/web/src/server/db/schema.ts` | A new step at the end of the list, never a change to an old one: [how](docs/operations.md#changing-the-database) |

## Rules that hold everywhere

- **The AI understands the conversation, the code decides.** If something can be calculated or checked, it does not depend on the model following an instruction.
- **Nothing is written to the ticket system before the employee confirms it,** and every write has an idempotency key.
- **Who the person is comes from the session,** never from the model or from the request.
- **Someone else's ticket is "not found".**
- **A regular expression that reads what people write** goes into `apps/web/test/long-messages.test.ts`. A slow one stops the server for everybody.
- **What people write is never logged.**
- Everything in the repository is in English, except the translations.

## Good places to start

- A connector for Zammad, Jira Service Management, Freshservice or the system you use.
- Searching the [knowledge base of GLPI](docs/glpi.md#limits).
- Screens in a third language, next to `apps/web/src/lib/i18n/pt.ts`.
- A conversation the agent handled badly, as a new [eval case](docs/evals.md).
