# People's data

What the assistant keeps about people, who receives it and how to delete it. It describes what the software does; the rules your company must follow (LGPD, GDPR…) are for the company to check, with whoever takes care of privacy there.

- [What is kept, and where](#what-is-kept-and-where)
- [What goes to the AI](#what-goes-to-the-ai)
- [What people are told](#what-people-are-told)
- [How long it is kept](#how-long-it-is-kept)
- [When someone asks for their data](#when-someone-asks-for-their-data)
- [Before using it with real people](#before-using-it-with-real-people)

## What is kept, and where

| Where | What | For how long |
|---|---|---|
| App database | Conversations: name, email, department, what the employee, the assistant and the analyst wrote, the drafts, and the record of each decision ("why?") | [`RETENTION_DAYS`](#how-long-it-is-kept) |
| App database | Sign-in sessions: name, email, department. Never the password | Until they end |
| App database | Record of writes to the ticket system: ids of the person and of the ticket, no text | With its conversation; 30 days or more for requests from Google Forms |
| Ticket system | The tickets, with the text the employee confirmed and the replies the analyst saved | Its own rules |
| Logs | Ids, times, who answered. [Never what people write](operations.md#logs) | Wherever you keep them |
| Backups | Everything in the databases | Until you delete them |

The employee sees their own conversations and tickets. **Every analyst sees every conversation**, because any of them may have to take it.

Passwords and card numbers are taken out of what the employee writes, before it is stored: "my password is Abc123!" becomes "my password is [password removed]". It covers the clear cases only, in English and Portuguese: what may be something else, such as "reset the password to Office365", stays, because the text also goes to the ticket. A temporary password that an analyst sends stays in the conversation, for the employee to read, and does not go to the AI.

## What goes to the AI

For each message the AI answers, the provider in `LLM_PROVIDER` (or `LLM_FALLBACK_PROVIDER`, if the first one fails) receives:

- the last 14 messages of the conversation;
- the name and the department of the employee, not the email;
- what the assistant looked up to answer: their tickets, with the description and the latest history, and help center articles.

Nothing goes to the AI while the conversation is with an analyst, or in basic mode (`LLM_PROVIDER=none` and `LLM_FALLBACK_PROVIDER=none`).

What the provider does with it depends on the plan you have there. On 2026-12-24:

- **Gemini, free plan:** Google may use what is sent to improve its products, people may review it, and [its terms](https://ai.google.dev/gemini-api/terms) say not to send personal or confidential information. In the European Economic Area, Switzerland and the United Kingdom, the rules of the paid plan apply. **Do not use it with real people elsewhere.**
- **Gemini, paid plan:** not used to improve products; kept for a limited time to detect abuse.
- **Groq:** [not kept by default](https://console.groq.com/docs/your-data), except for up to 30 days to investigate errors or abuse. "Zero Data Retention", in its settings, turns that off.
- **`LLM_PROVIDER=custom`:** goes to the address you choose. With a model on your own server, nothing leaves the company.

Read the current terms before you decide: they change.

## What people are told

Below the message field, the chat always says who reads what is written there: "An AI (Gemini, Groq) and the support team read what you write. Do not send passwords." The names are the ones configured. In basic mode, it only mentions the support team.

`PRIVACY_URL` adds a link, "How your data is used", to a page of your company.

## How long it is kept

`RETENTION_DAYS` is the number of days until a conversation is deleted, with its messages, drafts and decisions. `.env.example` comes with 180. Without the variable, or with 0, nothing is deleted.

- It counts from when the conversation was closed or, if the employee left it open with the assistant, from the last message.
- A conversation that waits for an analyst, or is with one, is never deleted by itself: close it first.
- The app checks every hour. **There is no undo**, except for a [backup](operations.md#backup-and-restore).
- The tickets are not touched.

## When someone asks for their data

```
npm run people-data -- export maria@company.com
npm run people-data -- delete maria@company.com
```

The first one writes a JSON with everything the app keeps about that person. The second one shows what would be deleted, and deletes it with `--yes` at the end: conversations (open ones too) and sessions. With Docker, put `docker compose exec app` before the command.

What they do not cover: tickets, which are in the ticket system; backups; the logs; what an analyst wrote in other people's conversations; and what the AI provider keeps.

## Before using it with real people

1. Turn on the [real sign-in](sign-in.md). The demo one accepts any password.
2. Choose an AI plan that may receive personal data, or your own model.
3. Set `RETENTION_DAYS`, and decide how long backups and logs are kept.
4. Write the page behind `PRIVACY_URL`: what is collected, why, who receives it, for how long and who to talk to.
5. Run `npm run doctor`: it warns about the first three.
