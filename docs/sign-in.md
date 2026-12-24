# Real sign-in

By default the app uses a demo sign-in that accepts any password. With `SIGN_IN=oidc`, people sign in with the account
they already have (Google, Microsoft Entra ID, Okta, Keycloak or any other OpenID Connect provider), and the password is
never typed in this app.

- [Google, step by step](#google)
- [Microsoft Entra ID and others](#microsoft-entra-id-and-others)
- [Who can enter, and as what](#who-can-enter-and-as-what)
- [If something goes wrong](#if-something-goes-wrong)

## Google

You need the address people will open. The examples use `http://localhost:3000`, to try it on your computer.

**1. Register the app** at https://console.cloud.google.com/auth/overview (create a project if it asks) and click **Get started**:

- App name and support email: yours.
- Audience: **Internal** if your company uses Google Workspace, so only its accounts are accepted. Otherwise, **External**; while the app is in testing, add the emails that will sign in under **Audience → Test users**.

**2. Create the client** at https://console.cloud.google.com/auth/clients → **Create client**:

- Application type: **Web application**.
- **Authorized redirect URIs**: the address of the app followed by `/api/auth/callback`, for example `http://localhost:3000/api/auth/callback`. Add one line for each address (your computer, the server).
- Copy the client ID and the **client secret**. Google shows the full secret only once.

**3. Fill in `.env`:**

```bash
SIGN_IN=oidc
OIDC_CLIENT_ID=….apps.googleusercontent.com
OIDC_CLIENT_SECRET=…
# Address people open. Not needed on localhost:3000 or on Render (except with your own domain).
APP_ORIGIN=https://it.example.com
# Only with the sample service desk: who can enter.
SERVICE_DESK_PEOPLE='Maria Lopes <maria@example.com>; Rui Dias <rui@example.com> analyst N2'
```

On Render, the same variables go in **Environment**, without the quotes.

**4. Restart the app and run `npm run doctor`.** It checks the client and shows the exact redirect address to register.

## Microsoft Entra ID and others

Register a web application at the provider, with the redirect address `https://YOUR-APP/api/auth/callback` and the scopes
`openid email profile`. Then:

```bash
SIGN_IN=oidc
OIDC_ISSUER=https://login.microsoftonline.com/YOUR-TENANT-ID/v2.0
OIDC_CLIENT_ID=…
OIDC_CLIENT_SECRET=…
OIDC_NAME=Microsoft
```

`OIDC_ISSUER` is the address that comes before `/.well-known/openid-configuration`.

**Microsoft does not say whether an email was verified**, so nobody enters until you set `OIDC_TRUST_EMAIL=true`. It means
"the administrators of this provider control the emails". Only use it with the tenant of your own company. The shared
addresses (`common`, `organizations`, `consumers`) are refused, because there anyone can create an account with any email.

This path was tested against an imitation of a provider, not yet with a real Microsoft account.

## Who can enter, and as what

The provider says **who the person is**. The **ticket system** says whether they can enter and with which role:

| Ticket system | Where the people come from |
| --- | --- |
| `http` (your own) | `GET /people?email=…`. With `"role": "analyst"`, the person opens the console ([guide](connectors.md)) |
| `builtin` (sample) | `SERVICE_DESK_PEOPLE`, besides the sample people. Read at startup: restart to apply a change |

- An account whose email is not there does not enter, even if the provider accepts it.
- For Google, the email only counts if it is from Gmail or Google Workspace. Google also lets anyone create a personal account with a company address and does not check later whether they still work there.
- Every 5 minutes, the app checks the directory again: who was removed is signed out, and who changed role gets the new one. If the directory does not answer, people who are already in stay in.
- The session lasts 12 hours at most and ends when the browser closes. Turning on the real sign-in ends every session of the demo one.
- **Sign out** leaves this app, not the Google or Microsoft account. The next sign-in asks which account to use.
- Disabling an account only at the provider blocks new sign-ins; a session that is already open lasts until it expires. To cut it right away, remove the person from the ticket system too.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `redirect_uri_mismatch` at Google | Register exactly the address that `npm run doctor` shows. Google may take a few minutes to apply it |
| "We could not confirm your account" | Usually the client ID or secret. Run `npm run doctor`; the reason is in the log, after `[sign-in]` |
| "This account is not registered" | The email is not in the ticket system (or in `SERVICE_DESK_PEOPLE`) |
| "We could not confirm that this email belongs to you" | See `OIDC_TRUST_EMAIL` above or, with Google, use the Workspace account |
| "That sign-in took too long…" every time | People open the app at an address different from `APP_ORIGIN` |
