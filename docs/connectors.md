# Connecting your ticket system

The assistant works with any ticket or service desk system through a **connector**. You choose it in `.env`:

| `TICKET_SYSTEM` | What it connects to |
| --- | --- |
| `builtin` (default) | The sample service desk that comes with the project (`services/service-desk`) |
| `glpi` | [GLPI](glpi.md) 10 or later |
| `http` | Your company's own system, through the small HTTP API below |

There are two ways to connect another system: put the HTTP API in front of it (any language, no change in this
project) or [write a connector](#writing-a-connector) in TypeScript.

> **Turn on the [real sign-in](sign-in.md) before connecting real data.** The default one is a demo that accepts any
> password: whoever opens the app can enter with a colleague's email and read their tickets. In production, the app refuses to
> start with a real system and the demo sign-in unless you set `ALLOW_DEMO_SIGN_IN=true`, for a test on a private network.

## What the core does for every system

These rules are in `packages/ticket-desk`, not in the connector, so they hold whatever the system is:

- **Privacy:** employees only see their own tickets. Someone else's ticket is "not found". Lists are filtered again, in case the system ignores the filter.
- **Duplicates:** a ticket almost identical to an open one from the same person is refused.
- **No double tickets:** each confirmed draft has a key. After a timeout, the next attempt looks for the ticket before creating another one, even if the system has no idempotency.
- **Only analysts resolve:** the console asks on behalf of an analyst, and the assistant never can.
- **Deadlines:** calculated from the priority, in business hours.
- **Missing features:** what the system does not have is hidden or replaced (see the table below).

## The HTTP API

```bash
TICKET_SYSTEM=http
TICKET_API_URL=https://tickets.example.com/api
TICKET_API_TOKEN=your-token
TICKET_API_FEATURES=history,reopen
TICKET_NUMBER_PREFIXES=SD-
```

`npm run setup` asks for these values, and `npm run doctor -- person@company.com` checks your API and that person without
writing anything.

Every request carries `Authorization: Bearer <TICKET_API_TOKEN>` and, on behalf of a person, `X-Actor-Id`. The token
gives access to everybody's tickets, so keep the API on HTTPS and out of reach of the browser.

### Required

| Request | Answer |
| --- | --- |
| `POST /tickets` with `requesterId`, `title`, `description`, `type`, `category`, `priority`, `priorityReason`, `impact`, `source` | `{ "ticket": … }` |
| `GET /tickets/{id}` | `{ "ticket": … }` or 404 |
| `GET /tickets?requesterId=…&status=open\|closed\|all&limit=100` (no `requesterId` = everybody) | `{ "tickets": [ … ] }`, most recently updated first |
| `POST /tickets/{id}/comments` with `body` | `{ "ticket": … }` |
| `GET /people?email=…` and `GET /people/{id}` | `{ "person": … }` or 404 |

A **ticket** needs `id`, `title`, `status`, `requesterId` and `createdAt`:

```json
{ "id": 1042, "title": "Printer does not print", "status": "in_progress", "requesterId": "7", "createdAt": "2026-10-27T10:00:00-03:00" }
```

- `status`: `awaiting_analyst`, `in_progress`, `awaiting_user`, `approved`, `resolved` or `closed`. Translate your own statuses to these.
- `priority`: `critical`, `high`, `medium` or `low`. Without it, `medium`.
- Dates in ISO 8601 with the time zone. Send `resolvedAt` if the system can reopen tickets, and `slaReferenceAt` if the deadline restarts after each support reply (without it, the deadline counts from the opening).
- Also accepted: `description`, `type` (`INC`, `REQ`), `category`, `priorityReason`, `impact` (`individual`, `team`, `company`, `unknown`), `assignedGroup` (`N1`, `N2`), `assigneeId`, `source`, `updatedAt`.

A **person** needs `id`, `name` and `email`. Send `"role": "analyst"` for who can use the console; the others are employees.

### Optional (`TICKET_API_FEATURES`)

| Feature | Request | Without it |
| --- | --- | --- |
| `idempotency` | Your API honors the `Idempotency-Key` header on every POST | Writes are not retried automatically; the core looks for the ticket before trying again |
| `history` | `GET /tickets/{id}/events` → `{ "events": [{ "at", "kind", "body" }] }` | The assistant does not see earlier comments, and a comment saved just before a timeout may be repeated |
| `reopen` | `POST /tickets/{id}/reopen` with `reason` | The assistant never offers to reopen |
| `transfer` | `POST /tickets/{id}/transfer` with `group` and `summary` | The summary is added to the ticket as information |
| `resolve` | `POST /tickets/{id}/resolve` with `note` (how it was solved, optional) | The console has no **Resolve** button |
| `articles` | `GET /articles?q=…&limit=…` → `{ "articles": [{ "id", "title", "body" }] }` | No help center suggestions |

`kind` is `created`, `comment`, `status_changed`, `transferred` or `reopened` (default: `comment`).

### Errors

Use 400 or 422 for invalid data, 401 and 403 for access, 404 for "does not exist" and 409 for a business rule. 429, 502, 503 and
504 mean "try again" (`Retry-After` is honored). The body can carry `{ "error": { "code": "…", "message": "…" } }`.

### Ticket numbers

`TICKET_NUMBER_PREFIXES` tells the chat how to recognize a ticket number in a sentence. Separate several with commas.

| Your numbers | Prefix | Employees can write |
| --- | --- | --- |
| `SD-42` | `SD-` | SD-42, sd-42 |
| `INC0012345` | `INC` | INC0012345, inc 0012345 |
| `1042` | `"#"` (default) | #1042, ticket 1042 |

Keep the quotes around `"#"`: in a `.env` file, a bare `#` starts a comment.

## Writing a connector

1. Implement `TicketConnector` (`packages/ticket-desk/src/connector.ts`): create, get, list and comment. Reopen, transfer, resolve and history are optional. The connector only translates; the rules stay in the core.
2. Say where the people come from (`PeopleDirectory`) and, if there is one, the `HelpCenter`.
3. Add its name to `TICKET_SYSTEMS` and build it in `apps/web/src/server/tickets/ticket-system.ts`.
4. Run the shared tests against it:

```ts
import { describeConnector } from '@sda/ticket-desk/contract-tests';

describeConnector('My system', () => ({ connector, people, employee, colleague, analyst }));
```

`packages/ticket-desk/src/http-api-connector.ts` is a complete example, and `glpi-connector.ts`, in the same folder, is one for a system with its own vocabulary.
