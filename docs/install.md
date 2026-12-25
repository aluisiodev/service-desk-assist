# Settings and commands

What the [README](../README.md) leaves out: Docker, the rules of your company and every command.

## With Docker

- The databases live in the Docker volume `data` and survive updates. To update: `git pull` and `docker compose up -d --build`.
- An AI or a ticket system on the same computer is `http://host.docker.internal:PORT` for the app inside Docker, not `localhost`.
- To let colleagues on a private network try it, with made-up data, change `127.0.0.1:3000:3000` to `3000:3000` in `docker-compose.yml`.

## Your company's rules

All in `.env`, with no code changes: name, phone, language, time zone, support hours, days off and the deadline for each priority. For example:

```bash
BUSINESS_HOURS=8:30-17:30
BUSINESS_DAYS=mon-sat
HOLIDAYS=2026-12-25,2027-01-01
SLA_HIGH='2 business hours'
```

To apply a change, run `docker compose up -d` again (`docker compose restart` does not read `.env`) or restart `npm run dev`. The deadlines of open tickets are calculated again with the new rules. The screens are in English and Portuguese: they follow the language of the browser or, with `DEFAULT_LANGUAGE=pt` (or `en`), start in that language for everyone. Each person can change it with the button in the menu. The AI replies in the language each person writes in, and basic mode in the language of their screens.

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Asks the questions and writes `.env` |
| `npm run doctor` | Checks the variables, the AI and the ticket system, and says what to fix. With an email (`npm run doctor -- person@company.com`), checks that person too. It only reads |
| `npm run dev` | Service desk + app in development mode |
| `npm run build` and `npm start` | Production build of the app, and running both services |
| `npm test` | Unit and integration tests (Vitest), with no network and no AI key |
| `npm run test:e2e` | End-to-end browser tests (Playwright). The first time: `npx playwright install chromium` |
| `npm run evals` | Evals of the agent's decisions against the real AI (every provider configured in `.env`), with an error rate: [how they work](evals.md) |
| `npm run benchmark:workspace` | Measures the Google Workspace integration with simulated outages (after `npm run build`) and saves the result to `docs/benchmarks` |
| `npm run load:test` | Measures how many people the app can serve at the same time (after `npm run build`), with temporary databases and no AI: [how to read it](load-test.md) |
| `npm run agent:smoke` | Talks to the real AI and shows every decision (manual inspection) |
| `npm run agent:models` | Lists the models your `.env` keys can use |
| `npm run typecheck` | Strict type checking in every package |
| `npm run format` | Formats the code (Prettier) |
| `npm run db:reset` | Recreates the service desk database with the sample data and empties the app database |
| `npm run usage` | How much the assistant is used, how fast it answers and the tokens it spends: [example](operations.md#use-and-cost) |
| `npm run people-data` | Exports or deletes what the app keeps about one person: [how](privacy.md#when-someone-asks-for-their-data) |
| `npm run db:backup` and `npm run db:restore` | Copy the databases to a folder, and put a copy back: [how](operations.md#backup-and-restore) |
