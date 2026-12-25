# How the quality is checked

## The agent's decisions

In three layers, from the cheapest to the most expensive:

1. **Rules in code, tested.** What can be calculated does not depend on the model: priority, deadline, duplicates, reopening, privacy, confirmation and mandatory handoff. If the model gets it wrong, the rule corrects or refuses it.
2. **Agent tests with a scripted model** (`apps/web/test/agent.test.ts`). Mastra, the tools and the service desk are the real ones; only the "brain" is simulated. They cover what the code does with every possible decision of the model, including the bad ones: a reply without a decision, JSON in the text, a provider error in the middle of the turn.
3. **Evals against the real AI** (`npm run evals`). 149 conversations with an expected result: 104 to work on the agent and 45 kept apart, to measure it. They include typos, vague requests, messages in Portuguese and attempts to get around the rules. The criteria look at the behavior (draft, handoff, tickets shown), and they also count how often the AI claims something with nothing behind it, whether or not the app caught it. The result is an error rate with its margin. What is measured, what is not and how to publish a result: [docs/evals.md](evals.md).

## Tests

| What | How |
|---|---|
| Service desk rules | Unit tests with a fixed clock (`packages/domain/test`) |
| Ticket core and connectors | One set of tests that every connector must pass, plus lost answers, simultaneous confirmations and a system that ignores the filters |
| Service desk | Tests of the real API with a temporary database: privacy, duplicates, idempotency, reopening, outages |
| Conversations and console | States, message limit, handoff, take/reply/hand back/close, reply saved to the ticket (also with the system down), resolving a ticket, concurrency between analysts, queue (labels, filters, order) |
| Real sign-in | An imitation of a provider, over real HTTP: forged, expired, reused or someone else's answers, unverified emails, roles, access removed, and the demo sign-in not working as a way around it |
| Languages | The language of the browser and the one chosen, the same blanks in both languages, a translation for every label and fixed error, the notices of a real conversation read in Portuguese, and basic mode understanding and answering in Portuguese, with a translation for every sentence it says |
| Usage limits | Per-minute window, daily quota with day change and restart, switch to basic mode |
| Basic mode | Replies against the real service desk (no network), including with the system down |
| AI agent | **Simulated** model with a script: opening a ticket, duplicates, privacy, low confidence, critical case, confirmation by text, false claims sent back or cut, security incidents, Gemini → Groq → basic mode, reply without a decision discarded |
| Google Workspace | The Apps Script code (form and daily robot) runs in Node with imitations of the spreadsheet, the email and the API; the app routes run against the real service desk |
| Evals | `npm run evals`: 149 cases, against the AIs configured in `.env`. The cases themselves are tested without AI: an ideal agent must pass each one and a careless one must fail |
| Browser | `npm run test:e2e` (Playwright, production build): login and roles, chat, "why?", privacy, confirming a draft, reloading without losing the conversation, handoff with two people at the same time (employee and analyst), two analysts competing for the conversation, reply saved to a ticket and the ticket resolved, conversation with an analyst with no per-minute limit and with the counter paused, phone with no horizontal scrolling, screens in Portuguese |
| Load | `npm run load:test`: up to 1,000 simulated people in the chat and the console, without AI: [results and limits](load-test.md). Run by hand, not on GitHub, because the numbers depend on the machine |

In numbers: **1,187 unit and integration tests** (`npm test`) and **23 browser tests** (`npm run test:e2e`). GitHub Actions runs all of them on every push, together with formatting and type checking, with no secrets and no AI keys.

The end-to-end tests run without AI (basic mode), on their own ports (3100 and 4110) and with temporary databases, so they give the same result on any machine. The AI's decisions are left to the agent tests and the evals.
