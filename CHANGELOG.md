# Changelog

## Unreleased

- Information written as "INC-123: text" is now a draft to confirm, instead of being saved right away.
- Fix: a "yes" confirmed a waiting draft even when it answered something else. By text, it only counts right after the draft; the Confirm button always works.
- Fix: a ticket similar to one opened after the draft was prepared was created anyway. The employee now sees the open ticket and decides.
- Fix: two first visits at the same time opened two conversations.
- Basic mode asks whether the problem is solved when it is not sure, and the word "analyst" alone in a sentence no longer calls one.
- Fix: with a draft waiting, thanks or a goodbye ("great, thanks", "ok, that's all") created the ticket. Only an explicit yes confirms by text now; in basic mode, thanks reminds the employee that the draft was not sent.
- Fix: a question after a ticket number ("INC-20311: any news?") was saved as a comment on the ticket. It is now answered instead.
- Fix: basic mode took "still not fixed" as solved.
- Fix: confirming a critical draft with an analyst already in the conversation returned an error and left the ticket in N1. The ticket now goes to N2 and the analyst keeps the conversation; a conversation waiting in the queue moves to N2 as critical.
- Fix: a reply the assistant was still generating appeared after an analyst took over. It is now dropped, with any draft it had prepared.
- Easy install: `npm run setup` asks the questions and writes `.env`, `npm run doctor` checks the AI and the ticket system, and `docker compose up` starts everything.
- Company name, support phone, time zone, support hours, days off and deadlines are now variables (`COMPANY_NAME`, `TIME_ZONE`, `BUSINESS_HOURS`, `SLA_*`…), with daylight saving time. Without them nothing changes, except that the sample phone extension is no longer shown.
- Signing in works on pages opened over plain http in production: on a local network and, in Safari, on `http://localhost`. Over HTTPS the session cookie is still secure.
- Connect any ticket system: the rules (privacy, duplicates, deadlines, no double tickets) moved to a core, `packages/ticket-desk`, and each system is a connector chosen in `TICKET_SYSTEM`.
- `TICKET_SYSTEM=http`: connects your company's own system through a small HTTP API (`docs/connectors.md`).
- A real system only starts in production with `ALLOW_DEMO_SIGN_IN=true`, because sign-in still accepts any password. Any email domain can sign in, as long as the person is in the directory.
- Ticket numbers of any format, not only INC-123 and REQ-123 (`TICKET_NUMBER_PREFIXES`).
- Shared tests that every connector must pass (`@sda/ticket-desk/contract-tests`).
- Through the assistant, an analyst now only sees their own tickets; the console still shows everyone's.
- Your own AI through `.env`: any API in the OpenAI format (`LLM_PROVIDER=custom` and the `LLM_CUSTOM_*` variables). The evals and `agent:smoke` accept it too.
- Fix: a second transfer of the same ticket in the same conversation (N1, back to the agent, then N2) was ignored by the service desk.
- Fix: after emptying only the app database, a new ticket could return an old one instead of being created.
- MIT license.
- The whole project is now in English: screens, AI replies, sample data, Google form and script, documentation, tests and internal values.
- Internal values changed (status, priority, category, article ids), so **both databases must be recreated** with `npm run db:reset`, which now also empties the app database (see "Deploying" in the README).
- Page addresses changed: `/atendimento` is now `/support` and `/perfil` is now `/profile`.
- Daily robot in Google Apps Script: sends pending responses again, updates the Dashboard sheet and emails a summary to the analysts (`REPORT_RECIPIENTS` property).
- Benchmark of the integration with simulated outages (`npm run benchmark:workspace`).
- GitHub Actions runs formatting, type checking and every test on each push.
- The Google form must be created again: the questions, options and columns are the contract with `Mapping.gs`.
- Packages moved to the `@sda/*` scope, and the sample emails to `@example.com` (a domain reserved for examples, RFC 2606).
- The session cookie has a new name: anyone who was signed in has to sign in again.
- Next.js 16.5.3 and hono 4.13.28, because of security advisories.
- New logo: a speech bubble with a check mark.
- Tickets from Google Forms, with Google Apps Script (`integrations/google-workspace`): routes `/api/integrations/workspace/tickets` and `/report`, turned on by the `WORKSPACE_INTEGRATION_KEY` variable.
- Fix: simultaneous requests with the same `Idempotency-Key` created more than one ticket.
