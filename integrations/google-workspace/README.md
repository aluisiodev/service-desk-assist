# Google Workspace integration

An employee answers the Google form **"Open an IT ticket"**. A Google script (Apps Script) sends the response to Service-desk assist, which decides the priority by rule and opens the ticket. The script writes the result to the spreadsheet and sends a confirmation email. Every morning, a scheduled robot sends again whatever was left pending, updates a dashboard and emails a summary to the analysts.

```
Google Forms ──▶ "Tickets" spreadsheet ──▶ onFormSubmit (Apps Script)
                        ▲                       │  POST /api/integrations/workspace/tickets
                        │                       │  x-integration-key · Idempotency-Key
                        │                       ▼
   number, priority, reason and deadline ◀── Service-desk assist
                                                │
                                                └──▶ confirmation email (number, deadline and suggested article)

Every day, between 8 and 9 ──▶ runDailyRobot (Apps Script)
                                 1. sends the "Pending" responses again
                                 2. GET /api/integrations/workspace/report ──▶ "Dashboard" sheet
                                 3. summary email to the analysts
                                 4. one row in the "Robot log" sheet
```

![Demo: the Google Forms response lands in the spreadsheet, becomes a critical ticket with a number and a deadline, and triggers a confirmation email](../../docs/demo-google-forms.gif)

Recorded on the deployed app, with sample data and shortened waits. The email address is hidden, and Google's own buttons and labels, which follow the account's language, were translated or left out.

**Measured with the ticket system failing on purpose** (5% chance of a 4 s outage per request): 100 out of 100 tickets were opened, half of them in up to 0.19 s and 95% in up to 4.26 s, because the integration waits for the outage to end and tries again. Sending all 100 again with the same keys created no duplicate. These are local numbers, with no internet latency: [method and full result](../../docs/benchmarks/workspace-2026-12-22.md).

## Files

| File | What it does |
|---|---|
| `src/Mapping.gs` | Pure functions: Forms response → API body, API response → spreadsheet and email. This is the tested part |
| `src/Report.gs` | Pure functions of the robot: API report → dashboard and summary email |
| `src/Api.gs` | HTTP calls with up to 3 attempts and the same `Idempotency-Key` |
| `src/Sheet.gs` | Reading from and writing to the spreadsheet; **Log** (HTTP code and latency of every response), **Dashboard** and **Robot log** sheets |
| `src/Mail.gs` | Confirmation email and daily summary |
| `src/Robot.gs` | The daily robot, step by step |
| `src/Triggers.gs` | Forms trigger, and installing the triggers from code |
| `src/Config.gs` | Reads the Script properties |
| `setup/CreateForm.gs` | Runs once, in a separate project: creates the form and the spreadsheet |
| `appsscript.json` | Manifest: time zone and permissions |

## Permissions (scopes) and why

| Scope | What for |
|---|---|
| `spreadsheets.currentonly` | Read and write **only this spreadsheet**, not the others in the account |
| `script.external_request` | Call the app's API |
| `script.send_mail` | Send the confirmation email and the daily summary. The script uses `MailApp`, which can only send; `GmailApp` would ask for access to the inbox |
| `script.scriptapp` | Create the triggers from code (`installTriggers`) |

## Setup

Before you start, the app must be deployed with this version, with the databases recreated (see [Deploying](../../docs/operations.md#deploying)) and with the `WORKSPACE_INTEGRATION_KEY` variable set. To generate the key:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 1. Create the form and the spreadsheet

1. Open <https://script.google.com>, create a new project and delete the code that comes in it.
2. Paste the contents of `setup/CreateForm.gs`, save, choose `createSupportForm` and click **Run**.
3. Authorize it. Since the script is yours and was not verified by Google, a warning may show up: **Advanced → Go to project**.
4. The execution log shows three links: edit the form, answer it, and the spreadsheet.
5. In the form, under **Settings → Responses → Collect email addresses**, choose **Verified**.
6. You can delete that Apps Script project: it had broad permissions and is no longer needed.

### 2. Put the script in the spreadsheet

Open the **Tickets** spreadsheet → **Extensions → Apps Script**. That creates the script bound to the spreadsheet. Then choose one of the two ways.

**By hand (nothing to install):**

1. Under **Project Settings**, turn on **Show "appsscript.json" manifest file in editor**.
2. Replace the contents of `appsscript.json` with the file in this folder.
3. Copy the contents of the files in `src/` and paste them into the `Code.gs` that came with the project. A single file is enough, because Apps Script puts every file in the same scope. In PowerShell, in this folder, this copies them all to the clipboard:

```powershell
Get-Content src\*.gs -Encoding UTF8 | Set-Clipboard
```

**With [clasp](https://github.com/google/clasp), Google's command-line tool** (it asks for broad permissions over your Apps Script projects):

1. Under **Project Settings**, copy the **Script ID**.
2. Turn on the Apps Script API at <https://script.google.com/home/usersettings>.
3. In the terminal, in this folder (`integrations/google-workspace`):

```powershell
Copy-Item .clasp.json.example .clasp.json   # paste the script ID into it
npx @google/clasp login
npx @google/clasp show-file-status          # must list appsscript.json and the 8 files in src/
npx @google/clasp push
```

`push` replaces whatever is in the editor with what is in this folder. `.clasp.json` stays out of git.

### 3. Configure and turn on

1. In the editor, under **Project Settings → Script properties**, add:

| Property | Value |
|---|---|
| `SERVICE_DESK_URL` | Address of the deployed app, with `https://` |
| `WORKSPACE_INTEGRATION_KEY` | The same value as the app's variable |
| `EMAIL_ALIASES` | For demos only: `{"you@gmail.com":"ana.souza@example.com"}` |
| `REPORT_RECIPIENTS` | Who gets the daily summary, separated by commas. Empty = no summary email |

2. Reload the editor, choose `installTriggers` and click **Run**. It creates two triggers: one for every form response and one for the robot, every day between 8 and 9.

`EMAIL_ALIASES` exists because the sample employees use `@example.com`, a domain that receives no email. With the alias, the ticket is opened as Ana Souza and the confirmation reaches your inbox. In a real company, this property stays empty.

### 4. Test

1. Answer the form. In a few seconds the row gets a number, priority, reason and deadline. The email can take a few minutes.
2. In the editor, run `reprocessLastResponse`. The same response is sent again: the number stays the same, no new ticket shows up and no other email goes out. That is the `Idempotency-Key` at work.
3. In the editor, run `runDailyRobot`. The **Dashboard** and **Robot log** sheets show up, and the summary reaches the addresses in `REPORT_RECIPIENTS`.

## What each status means

| Integration status | Meaning |
|---|---|
| Opened | Ticket created and confirmation sent |
| Possible duplicate | The person already has a nearly identical open ticket; the **Ticket** column shows which one |
| Rejected | Invalid data, or an email that does not belong to an employee. Repeating does not help |
| Pending | The app did not respond, or the configuration is wrong. It can be sent again with no risk of duplicating |

## Decisions

- **Priority by rule, with no AI.** The form already gives the facts in closed fields (who is affected, whether it stops the work, whether there is a workaround). A fixed rule always gives the same answer, costs nothing and is easy to test.
- **The idempotency key comes from the response.** The spreadsheet trigger does not give the Forms response id. The script calculates a hash of spreadsheet + submission date and time + email: the same response always produces the same key. It is stored in the **Response ID** column.
- **Marks the row "Pending" before calling the app.** If the run stops halfway, the row is not lost: the robot picks it up the next morning.
- **The robot only touches responses older than 10 minutes.** Google stops any run at 6 minutes, so by then `onFormSubmit` is no longer working on them, and nobody gets two confirmation emails.
- **`LockService` keeps two robots from running together.** Without it, running it by hand during the scheduled run would send the summary twice.
- **The robot has a time budget.** With the app down, each response can take more than a minute of attempts. After 2 minutes it stops resending, so the report and the email still fit in the 6 minutes Google allows.
- **One failing step does not stop the others.** If the app is down, the analysts still get an email saying so, and the run is marked as failed in the Apps Script panel.
- **The app decides what is overdue.** Business hours and the paused clock are already calculated and tested there; the script only copies the result.
- **Columns found by name, not by position.** You can reorder the spreadsheet without breaking the script. Do not rename the Forms questions: they are the contract with `Mapping.gs`.

## Limitations

- **Verified email:** with **Verified**, Google confirms who answered. With "Responder input", anyone can type someone else's email and open a ticket in their name.
- **Free account:** Google limits emails and calls per day ([quotas](https://developers.google.com/apps-script/guides/services/quotas)).
- **App on the free plan:** if it is asleep, the first call can be slow or fail. The 3 attempts cover some of the cases; the rest stay "Pending" until the robot runs.
- **The daily report shows up to 100 open tickets**, the maximum the app returns. Above that, the dashboard says the list is partial.
- **The tests do not use Google.** `test/` runs the logic in Node with imitations of the spreadsheet, the email and the API. How it works on the real Google is checked by step 4.
