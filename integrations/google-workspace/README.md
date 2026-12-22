# Google Workspace integration

An employee answers the Google form **"Open an IT ticket"**. A Google script (Apps Script) sends the response to Service-desk assist, which decides the priority by rule and opens the ticket. The script writes the result to the spreadsheet and sends a confirmation email.

```
Google Forms ──▶ "Tickets" spreadsheet ──▶ onFormSubmit (Apps Script)
                        ▲                       │  POST /api/integrations/workspace/tickets
                        │                       │  x-integration-key · Idempotency-Key
                        │                       ▼
   number, priority, reason and deadline ◀── Service-desk assist
                                                │
                                                └──▶ confirmation email (number, deadline and suggested article)
```

## Files

| File | What it does |
|---|---|
| `src/Mapping.gs` | Pure functions: Forms response → API body, API response → spreadsheet and email. This is the tested part |
| `src/Api.gs` | HTTP call with up to 3 attempts and the same `Idempotency-Key` |
| `src/Sheet.gs` | Reading from and writing to the spreadsheet; **Log** sheet with the HTTP code and latency of every run |
| `src/Mail.gs` | Confirmation email |
| `src/Triggers.gs` | Forms trigger, and installing the trigger from code |
| `src/Config.gs` | Reads the Script properties |
| `setup/CreateForm.gs` | Runs once, in a separate project: creates the form and the spreadsheet |
| `appsscript.json` | Manifest: time zone and permissions |

## Permissions (scopes) and why

| Scope | What for |
|---|---|
| `spreadsheets.currentonly` | Read and write **only this spreadsheet**, not the others in the account |
| `script.external_request` | Call the app's API |
| `script.send_mail` | Send the confirmation email. The script uses `MailApp`, which can only send; `GmailApp` would ask for access to the inbox |
| `script.scriptapp` | Create the trigger from code (`installTriggers`) |

## Setup

Before you start, the app must be deployed with this version, with the databases recreated (see "Deploying" in the root README) and with the `WORKSPACE_INTEGRATION_KEY` variable set. To generate the key:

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
3. For each of the 6 files in `src/`, create a script file with the same name (without `.gs`) and paste its contents. Delete the `Code.gs` that came with the project.

**With [clasp](https://github.com/google/clasp), Google's command-line tool** (it asks for broad permissions over your Apps Script projects):

1. Under **Project Settings**, copy the **Script ID**.
2. Turn on the Apps Script API at <https://script.google.com/home/usersettings>.
3. In the terminal, in this folder (`integrations/google-workspace`):

```powershell
Copy-Item .clasp.json.example .clasp.json   # paste the script ID into it
npx @google/clasp login
npx @google/clasp show-file-status          # must list appsscript.json and the 6 files in src/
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

2. Reload the editor, choose `installTriggers` and click **Run**.

`EMAIL_ALIASES` exists because the sample employees use `@example.com`, a domain that receives no email. With the alias, the ticket is opened as Ana Souza and the confirmation reaches your inbox. In a real company, this property stays empty.

### 4. Test

1. Answer the form. In a few seconds the row gets a number, priority, reason and deadline. The email can take a few minutes.
2. In the editor, run `reprocessLastResponse`. The same response is sent again: the number stays the same, no new ticket shows up and no other email goes out. That is the `Idempotency-Key` at work.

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
- **Marks the row "Pending" before calling the app.** If the run stops halfway, the row is not lost.
- **Columns found by name, not by position.** You can reorder the spreadsheet without breaking the script. Do not rename the Forms questions: they are the contract with `Mapping.gs`.

## Limitations

- **Verified email:** with **Verified**, Google confirms who answered. With "Responder input", anyone can type someone else's email and open a ticket in their name.
- **Free account:** Google limits emails and calls per day ([quotas](https://developers.google.com/apps-script/guides/services/quotas)).
- **App on the free plan:** if it is asleep, the first call can be slow or fail. The 3 attempts cover some of the cases; the rest stay "Pending".
- **The tests do not use Google.** `test/` runs the logic in Node with imitations of the spreadsheet, the email and the API. How it works on the real Google is checked by step 4.
