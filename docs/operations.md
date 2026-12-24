# Running it day to day

- [Deploying](#deploying)
- [Is it working?](#is-it-working)
- [Logs](#logs)
- [Use and cost](#use-and-cost)
- [Backup and restore](#backup-and-restore)
- [Starting over](#starting-over)
- [Updating](#updating)
- [Changing the database](#changing-the-database)

## Deploying

`render.yaml` describes the deployment on Render (one web service runs both processes), and both databases live on Turso (libSQL).

## Is it working?

`GET /api/health` answers `200 {"status":"ok"}` when the app can serve people, and `503` when it cannot (invalid configuration, or a database that does not answer). It needs no sign-in and says nothing else: the reason goes to the log.

Docker and `render.yaml` already use it. An uptime monitor can call it too. The ticket system and the AI are not part of it on purpose: without the AI, basic mode answers; without the ticket system, the app explains it to the employee. Restarting the app would not bring either of them back.

`npm run doctor` tests everything, including the AI and the ticket system.

## Logs

One line per event, in the terminal of the app (`docker compose logs app`, or the **Logs** page on Render):

```
[conversations] replied request=4f1c9a2e conversation=c_8f… by="Gemini (gemini-flash-lite-latest)" intent=check_ticket confidence=0.92 ms=2140 tokens=2903
[agent] AI failed, trying the next one request=… conversation=c_8f… failed="Gemini (…)" reason="provider usage limit reached (429)" next="Groq (…)"
```

- `conversation` is the number at the end of the address in the console (`/console/c_8f…`). Searching for it shows everything that happened in that conversation.
- `request` is the code people see when something unexpected fails ("give support this code").
- `replied` has what is worth watching: who answered, how long it took, the tokens, and the reason when it called an analyst.
- `LOG_FORMAT=json` writes the same as JSON, for tools that index logs.

What people write is never logged. The errors of the AI providers are reduced to their message, because in full they carry parts of the conversation.

## Use and cost

`npm run usage` shows the last 30 days, and `npm run usage -- 7` the last 7:

```
Conversations: 42, from 17 people
  went to an analyst: 13 (31%)
    Employee asked for an analyst: 9
    Critical case: 4
Drafts: 25 prepared, 18 confirmed, 5 canceled
Replies, by who answered:
  Gemini (gemini-flash-lite-latest): 96 · half in up to 2.1 s, 95% in up to 6.4 s · 278,000 tokens
  service desk rules (no AI): 11 · half in up to 0.1 s, 95% in up to 0.3 s · 0 tokens
  corrected by the check of the text: 4
Tokens: 278,000, 6,619 per conversation. Your AI provider has the price.
```

(Made-up numbers.) A conversation that did not go to an analyst is not always a solved one: the person may have given up. Conversations already deleted by `RETENTION_DAYS` are not counted. `AI_DAILY_CALL_LIMIT` puts a ceiling on the cost: when it is reached, basic mode answers until the next day.

## Backup and restore

```
npm run db:backup                                    backups/2026-12-24T12-30-00/
npm run db:backup -- /other/folder
npm run db:restore -- backups/2026-12-24T12-30-00
```

The backup copies the databases of `.env`, local or on Turso, and the app can stay on. It has everything people wrote, so keep it as safe as the database itself, and delete old copies: conversations deleted from the app are still in them.

With a ticket system of your own, only the app database is copied. The tickets are in that system, with its own backups.

To **restore**, stop the app first. If the databases are not empty, the command shows what they have and stops; `--replace` deletes that and puts the backup back. It is all or nothing for each database.

With Docker, the databases are in the `data` volume, and the copy has to be there too:

```
docker compose exec app npm run db:backup -- /data/backups
docker compose cp app:/data/backups ./backups
```

```
docker compose stop app
docker compose run --rm app npm run db:restore -- /data/backups/2026-12-24T12-30-00 --replace
docker compose start app
```

On Turso you can also go back to a moment in time without a copy of your own (24 hours back on the free plan, when this was written): see [point-in-time recovery](https://docs.turso.tech/features/point-in-time-recovery). It creates another database, so `APP_DATABASE_URL` and its token have to change.

Try a restore once, in a test installation, before you need one.

## Starting over

`npm run db:reset` **deletes every ticket and conversation** and recreates the sample data. The commands that change databases use the ones in `.env`. For another one, such as the databases on Turso, give the addresses in the terminal, and close it afterwards:

```powershell
# Windows (PowerShell), in the project root
$env:SERVICE_DESK_DATABASE_URL = "libsql://SERVICE-DESK-DATABASE.turso.io"
$env:SERVICE_DESK_DATABASE_AUTH_TOKEN = "SERVICE-DESK-TOKEN"
$env:APP_DATABASE_URL = "libsql://APP-DATABASE.turso.io"
$env:APP_DATABASE_AUTH_TOKEN = "APP-TOKEN"
npm run db:backup
npm run db:reset
```

## Updating

Make a backup, bring the new version and start the app. It updates its own database the first time it opens it, and says so in the log. An update that fails leaves the database as it was.

To go back to the previous version, start it again: it works with a database that a newer version already updated, and only warns about it in the log.

## Changing the database

For who changes the code. The tables of the app are in `apps/web/src/server/db/schema.ts`, as a list of migrations.

- **Add a migration at the end** with the next number. Never edit one that was already released: it does not run again.
- **Only add** (a table, a column with a default, an index). While the new version starts, the previous one is still running, and it is the one that comes back if something goes wrong.
- **To remove or rename**, use two releases: in the first one, the code stops using the column; in the next one, a migration removes it.

The sample service desk (`services/service-desk`) has no migrations: it is there to try the app, and `npm run db:reset` recreates it.
