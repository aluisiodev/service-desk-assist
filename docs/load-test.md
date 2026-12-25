# Load test

How many people can use the app at the same time, and what gives in first.

**On one machine with 4 CPUs, 600 people with the chat open and 30 analysts got every answer fast** (95% of the requests in up to 58 ms, no errors). At 800 it still passed, with less room to spare: 95% in up to 274 ms, and up to 642 ms for the slowest action. At 1,000 it did not pass: the process of the app had no CPU left, and some answers took more than 20 seconds. No request failed at any level, and no ticket or update was lost or written twice.

This is without AI and with SQLite files. [What it does not say](#what-it-does-not-say) matters as much as the numbers.

## Results

Measured on 2026-12-25, on the code of version 0.1.0. The full tables, action by action, are in [docs/benchmarks/load-2026-12-25.md](benchmarks/load-2026-12-25.md).

| Employees + analysts | Requests/s | Chat messages/min | p50 | p95 | p95 of the slowest action | Errors | CPU of the app |
|---|---|---|---|---|---|---|---|
| 50 + 3 | 13 | 126 | 6 ms | 25 ms | 41 ms | 0 | 9% |
| 200 + 10 | 50 | 494 | 7 ms | 23 ms | 44 ms | 0 | 26% |
| 400 + 20 | 101 | 978 | 8 ms | 28 ms | 58 ms | 0 | 44% |
| 600 + 30 | 155 | 1,494 | 14 ms | 58 ms | 139 ms | 0 | 65% |
| 800 + 40 | 212 | 1,956 | 61 ms | 274 ms | 642 ms | 0 | 87% |
| 1,000 + 50 | 240 | 2,182 | 711 ms | 1,925 ms | 21,161 ms | 0 | 100% |

A level passes when every action has a p95 of up to 1 second and at most 1% of the requests fail. These limits are my choice, made before the final run.

The numbers up to 600 people changed little from one run to another. Close to the limit they change a lot: in an earlier run, with a slightly different routine, the p95 at 1,000 people was 652 ms. In that same run, 800 people did not pass: the requests of people still arriving counted, and loading the page took up to 1.3 seconds. Now the test waits for that rush to pass, so it says nothing about hundreds of people opening the app in the same few seconds. Read the limit as "around 800", not as an exact number.

## What gives in first

The CPU of the app, which is one Node.js process and so uses little more than one core. The service desk stayed at 11% or less, and the program that simulates the people at 26%.

- **SQLite runs inside that process.** With a local file, the app stops for everybody while a query runs. In a CPU profile at 800 people, about 38% of the busy time was inside SQLite, and more than half of that in statements that write.
- **About 70% of the requests are screens asking whether there is news,** the price of [polling](architecture.md#trade-offs). They are cheap one by one (5 to 6 ms), but there are many.

### The mode of the SQLite file

The app uses the default journal mode of SQLite (`delete`). The same test with the files in WAL mode (`--wal`, [full result](benchmarks/load-2026-12-25-wal.md)):

| Employees + analysts | p95, `delete` (today) | p95, WAL | CPU of the app, `delete` | CPU of the app, WAL |
|---|---|---|---|---|
| 600 + 30 | 58 ms | 32 ms | 65% | 62% |
| 800 + 40 | 274 ms | 55 ms | 87% | 75% |
| 1,000 + 50 | 1,925 ms | 111 ms | 100% | 94% |

In WAL mode, 1,000 people passed. It moves the limit but does not remove it: the CPU was at 94%. The app does not turn it on yet; it was one run of each, and backup and Docker volumes need a check first. After that, the next steps would be fewer polling requests and more than one process, which needs the [per-minute limit](architecture.md#trade-offs) outside the memory.

## What is simulated

`apps/web/scripts/load-test.ts` starts the production build and the sample service desk on their own ports, with temporary databases, and talks to them over HTTP. Each level adds people to the previous one, waits 15 seconds and measures for 30.

- **Each employee** has the chat open, which asks for news every 8 seconds (3 with an analyst), and does something about every 20 seconds: asks about their tickets, asks about one ticket, asks the help center, updates a ticket and confirms, opens a new ticket, loads the page again or asks for an analyst. With one, they keep writing until the analyst closes the conversation.
- **Each analyst** (1 for every 20 employees) has the console open, with its queue, conversation and tickets refreshing at the intervals of the real screen. They take a conversation, reply (saving it to a ticket, if there is one), resolve the ticket and close.

That is much more than people do in a real company, where most of them do not have the chat open. 600 people here send about 1,500 messages per minute.

At the end, the test compares what the app confirmed with the database: the final run confirmed 603 new tickets and 1,489 updates, all of them there, once each.

## What it does not say

- **How it behaves with AI.** Basic mode answered here. An AI reply takes seconds (6.2 s on average in the [evals](evals.md)), and its real limit is the quota of the provider and `AI_DAILY_CALL_LIMIT`. The work the agent itself does in the app was not measured.
- **How fast new tickets are opened in the chat.** Basic mode does not open them, so they came in through the route of the Google form, which writes to the service desk in the same way.
- **How it behaves on Turso or on Render.** With a remote database, each query is a trip over the network: more waiting, less CPU. The machine of a free plan is also much smaller than this one.
- **How fast GLPI or another ticket system answers.** The sample service desk ran on the same machine.
- **Hours of use.** Each run takes about 5 minutes, with small databases, so it would not show a slow memory leak or a query that gets slow with a year of conversations.
- **The internet and the browser.** Everything ran on one machine. Signing in was not measured either.

## Running it

```bash
npm run build
npm run load:test                                   # about 5 minutes
npm run load:test -- --people 50 --seconds 10       # one quick level
npm run load:test -- --wal                          # SQLite in WAL mode
```

It needs no key and does not touch your `.env`, your databases or your ticket system: there is no option to point it at another address. The result is saved in `docs/benchmarks`. Close other programs first, because the numbers depend on the machine; compare only runs of the same one.

I wrote a script instead of using k6 or autocannon because each step needs something from the answer before it (the draft to confirm, the conversation to take), and the chat reports a failure inside an answer with status 200, which a general tool counts as a success. It also installs nothing.
