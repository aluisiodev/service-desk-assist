# Connecting GLPI

`TICKET_SYSTEM=glpi` connects the assistant to [GLPI](https://glpi-project.org) 10 or later. Employees open and follow their GLPI
tickets in the chat, analysts keep working in GLPI, and nothing has to be installed there.

**Tested** on 2026-12-24 with real installations of GLPI 10.0.27, 11.0.14 and 12.0.3, new and with the default settings. Not tested:
an installation in use by a company, with its own rules, templates, plugins, entities or LDAP. Try it on a copy of yours first.

## In GLPI

You need a Super-Admin for these steps.

1. **An account for the assistant.** In _Administration > Users_, create a user, such as `assistant`, with the **Supervisor** profile
   in the root entity, recursive. Another profile works if it has the ticket rights _See all tickets_ and _Change the priority_,
   can add followups and solutions, can see the history of a ticket (without it, only replies restart the deadline), and can read users, groups and ITIL categories. The Technician profile does not have
   _Change the priority_: without it, GLPI would replace the priority with another one, so the assistant refuses to work and says why.
2. **The API.** In _Setup > General > API_, turn on the REST API (called _Legacy REST API_ in the latest versions) and
   _Enable login with external token_. The login with credentials can stay off.
3. **An API client.** On the same page, GLPI only accepts requests from `localhost` at first. Add a client with the IPv4 address
   of the computer where the assistant runs. If you generate an application token there, copy it.
4. **The token.** Open the user `assistant` and, in the remote access keys, regenerate the **API token**, save and copy it.

The token gives access to everybody's tickets. Keep it only in `.env`, and GLPI on HTTPS.

## In the assistant

Run `npm run setup` and choose GLPI, or write in `.env`:

```bash
TICKET_SYSTEM=glpi
GLPI_URL=https://glpi.example.com     # the address people open in the browser
GLPI_USER_TOKEN=your-token
GLPI_APP_TOKEN=                       # only if the API client has one
```

Then check it, without writing anything in GLPI:

```bash
npm run doctor -- person@company.com
```

Turn on the [real sign-in](sign-in.md) before anyone else uses it.

### Optional

| Variable | What it does | Without it |
| --- | --- | --- |
| `GLPI_CATEGORIES=access=3,network_vpn=4,hardware=5,software=6,email=7,other=8` | Puts each ticket in one of your ITIL categories (the number is in the address of the category in GLPI). A category that is not listed uses the one of `other` | Tickets are opened with no category. If your ticket template requires one, GLPI refuses them |
| `GLPI_GROUPS=N1=1,N2=2` | The groups of the first and second level. A transfer assigns the ticket to the group | A transfer adds the summary to the ticket, and someone assigns it in GLPI |
| `GLPI_ANALYST_PROFILES=Technician,Supervisor` | Profiles that can use the analyst console, by name | `Super-Admin`, `Admin`, `Supervisor` and `Technician` |

## How it works

| In the chat or console | In GLPI |
| --- | --- |
| Open a ticket | A ticket with the employee as requester, and the assistant's account as writer |
| Add information | A followup in the name of the employee |
| Send to an analyst | The group and a followup with the summary |
| Resolve, in the console | A solution in the name of the analyst |
| Reopen (up to 7 days) | A followup that reopens the ticket |

- **Who can sign in:** active GLPI users, by any of their emails. Two active users with the same email cannot sign in, because there is no way to know who it is.
- **Priority:** critical is _Very high_, high is _High_, medium is _Medium_ and low is _Low_. A _Major_ ticket is read as critical.
- **Deadline:** it counts from the opening and restarts when an analyst writes a public followup or task, or the status changes. An analyst is who has one of the `GLPI_ANALYST_PROFILES`. It stops while the ticket is _Pending_, and the employee's answer in the chat takes it out of _Pending_.
- **Private followups** never reach the chat.
- **No double tickets:** GLPI has no idempotency key, so after a timeout the assistant looks for the ticket before creating another one.
- **Dates:** GLPI does not say its time zone. The assistant finds it by comparing the clocks, so both computers must be on time.

### Limits

- The first list of everybody's tickets after the assistant starts can take a few seconds, because the deadline of each ticket in progress is read from its history. After that, only the tickets that changed are read again.
- Tickets are opened in the default entity of the assistant's account, and analysts see in the console every ticket that account sees, whatever their entity. With entities that must not see each other, use one installation of the assistant for each.
- The deadlines in the chat are the ones of the assistant (`SLA_*`). The SLAs of GLPI are not read.
- The knowledge base of GLPI is not searched yet, because its articles can be restricted to some people.
- It uses the older REST API (`apirest.php`), the only one that exists in the three versions. The new one (`api.php/v2`) does not exist in GLPI 10.

## Running the tests against your own GLPI

`npm test` uses a simulated GLPI. To run the same tests against a real one, made only for this, because they create people and tickets:

```bash
GLPI_TEST_URL=http://localhost:8080 GLPI_TEST_TOKEN=… GLPI_TEST_ADMIN_TOKEN=… npx vitest run packages/ticket-desk/test/glpi-live.test.ts
```

`GLPI_TEST_TOKEN` is the token of an account like the assistant's, and `GLPI_TEST_ADMIN_TOKEN` the one of a Super-Admin.
