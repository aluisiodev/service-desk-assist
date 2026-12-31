# Changelog

## Unreleased

- A password given to a scammer ("I gave my password to a scammer", "passei minha senha para um golpista") is a security incident by rule, in English and Portuguese, with or without AI.
- The check of what the AI writes catches more false claims: short ones ("Done, ticket opened!"), a password that was reset or an account that was unlocked, and an analyst who is "already taking care of it" when none was called. "Don't worry, …" before a false sentence no longer hides it.
- Basic mode understands "I want to talk to support", tells who asks for a person about vacation or pay that it is not an IT topic, and answers a problem that no article is about by offering an analyst.
- Evals: a new criterion for the language of the reply, and its rate in the report. The published results are from before it.
- Groq is no longer offered as the main AI, because of its result in the evals (below). `npm run setup` recommends Gemini and offers Groq as its backup; an installation that already uses Groq as the main AI keeps working, and can keep that choice in the setup.
- Evals: new results with the assistant that also answers in Portuguese, on the 45 cases of the held-out set: no wrong decision with Gemini and 17 with Groq, the backup (37.8%). In `docs/evals.md`.
- Fix: when Groq's daily quota ran out, the evals did not stop. Every remaining case counted as an error "without a reply", and the run was marked finished, so the next day started over. A quota wrapped by the AI SDK's retries, or a reply that times out with no token spent, now stops the run, and the same command continues later.
- The screens are now in English and Portuguese (Brazil), for the employee and the analyst. They follow the language of the browser, and a button on the sign-in page and in the menu changes it. `DEFAULT_LANGUAGE` starts everyone in the language of the company, whatever the browser says.
- The assistant converses in Portuguese too. The AI replies in the language of the employee's message, and basic mode understands requests in both languages and answers in the language of the screens.
- A load test (`npm run load:test`) for the chat, the tickets and the console, with the first results in `docs/load-test.md`.

## 0.1.0 (2026-12-25)

The first release. What it does:

**For the employee**

- A chat in front of the ticket system: it shows the status and deadline of each ticket, answers from the help center, prepares new tickets and updates, and calls an analyst with a summary of the case.
- Nothing is written to the ticket system without a Confirm. A double click, a retry after an outage or an app that stops halfway never creates a second ticket.
- Priority, deadlines in business hours, duplicates, reopening (up to 7 days) and who can see each ticket are rules in code, not decisions of the AI.
- "why?" under each reply shows what was checked, the reason and who answered.
- Possible security incidents (phishing, malware, a leaked password, a lost or stolen device) go straight to N2 with the deadline of critical cases, in English or Portuguese, with or without AI.
- Passwords and card numbers are taken out of what the employee writes before it is stored or sent to the AI.
- Tickets can also come from a Google form, with a confirmation email (`integrations/google-workspace`).

**For the analyst**

- A console with the queue, the reason for each handoff and the employee's tickets. The analyst takes a conversation, replies, saves a reply to the ticket as an update, and resolves the ticket.

**AI**

- A Mastra agent with Gemini, then Groq if it fails. Any API in the OpenAI format works too (`LLM_PROVIDER=custom`), including a model on your own server.
- What the AI writes is checked before the employee reads it: an action that did not happen, a made-up ticket number or a made-up deadline goes back to the AI once and is cut if it insists.
- Basic mode, without AI, still finds tickets, searches the help center and calls an analyst when the AI fails, the daily quota runs out or there is no key.
- Evals: 149 conversations with an expected result, 45 of them kept apart. With Gemini (`gemini-flash-lite-latest`), 1 wrong decision in those 45 (2.2%) and no false claim. Details in `docs/evals.md`.

**Ticket systems and sign-in**

- `TICKET_SYSTEM`: `builtin` (a sample service desk), `glpi` (GLPI 10 or later, tested with new installations of 10, 11 and 12) or `http` (any system, through a small HTTP API). The rules live in a core, and every connector passes the same shared tests.
- Real sign-in with OpenID Connect (`SIGN_IN=oidc`): Google, Microsoft Entra ID or another provider. The demo sign-in, which accepts any password, is still the default, and a real ticket system refuses to start with it in production.

**Installing and running**

- `npm run setup` asks the questions and writes `.env`, `npm run doctor` checks the AI and the ticket system, and `docker compose up` starts everything.
- Company name, time zone, support hours, holidays and deadlines are variables in `.env`.
- The app updates its own database between versions, `npm run db:backup` and `db:restore` copy it, and `GET /api/health` says whether it can serve people.
- `RETENTION_DAYS` deletes finished conversations, `npm run people-data` exports or deletes what the app keeps about one person, and `npm run usage` shows use, speed and tokens.
- 1,064 unit and integration tests and 21 browser tests run on every push, without AI.

**Known limits**

- The screens are in English only, and the chat checks for news every few seconds instead of receiving it at once.
- The console has no search and no automatic assignment.
- GLPI has not been tested yet in a company that uses it, and its SLAs and knowledge base are not read.
- Groq, the fallback AI, has not been measured with the current evals.
