# CM Apps Login

The GitHub Pages login lives in `docs/`. Continue with Google opens the
existing Apps Script web app, which runs as the visitor and requests access to
their email address. After Google sign-in, Continue returns to the original
CharlesMaus site. Both sites use a short-lived handoff bound to the browser that
started sign-in, followed by a session scoped to that app.

## Google Apps Script deployment

1. Enable the Apps Script API in [Google Apps Script settings](https://script.google.com/home/usersettings).
2. From this directory, authenticate and deploy with clasp 3:

   ```sh
   pnpm dlx @google/clasp@3 login
   pnpm dlx @google/clasp@3 create-script --title "CM Apps Login" --type standalone --rootDir apps-script
   pnpm dlx @google/clasp@3 push
   pnpm dlx @google/clasp@3 create-deployment --description "CM Apps Login"
   pnpm dlx @google/clasp@3 list-deployments
   ```

3. If clasp does not list a Web app URL for the deployment, check **Deploy →
   Manage deployments** in the Apps Script editor. Select **Web app** if needed,
   with **Execute as user accessing the web app** and **Anyone with a Google
   account**. Use the resulting versioned URL ending in `/exec`.
4. Set `CM_APPS_SCRIPT_URL` in `docs/config.js` to that URL. For later releases,
   push the changes and use `clasp redeploy DEPLOYMENT_ID` to preserve the URL.

## GitHub Pages and DNS

Publish from the repository's `main` branch and `/docs` folder in **Settings →
Pages**. Set the custom domain to `login.charlesmaus.com`, then set the DNS
`CNAME` for `login` to the repository owner's `github.io` hostname
(`quinmaus.github.io` if hosted under the connected account). Enable **Enforce
HTTPS** when GitHub has issued the certificate.

Test the HTTPS page in a private window with a Google account allowed to use
the web app. After Google sign-in, follow Continue to see the signed-in account
at `login.charlesmaus.com`.

## Checklist

After CM Apps sign-in, My checklist appears on the login page and uses the
existing CM Apps session. It reads and updates the same account's tasks as the
standalone checklist.

The checklist uses the same Google sign-in deployment with `?app=checklist`.
The separately versioned session API verifies signed sessions before looking
up tasks by the authenticated account. On the first checklist sign-in, existing
tasks are copied from the visitor's original user properties if needed.
`docs/config.js` and `checklist-pages/config.js` hold both deployment URLs.
Keep the sign-in deployment set to run as the visitor. The API deployment uses
the same project properties, runs as its deployer, and authenticates browser
requests in `doPost`. Its GET handler only returns a status string.

The contents of `checklist-pages/` publish from the root of `main` in
`quinmaus/checklist`. GitHub Pages uses `checklist.charlesmaus.com`.
In Cloudflare, add a DNS-only CNAME with name `checklist` and target
`quinmaus.github.io`. Enable Enforce HTTPS in GitHub Pages when available.

To verify sign-in and data isolation, open the checklist in a browser profile
with one Google account, add a task, and reload. Open it in a separate browser
profile with a different Google account and verify that the first task is absent.

### Checklist administration

The session API deployment defines `isChecklistApi_()` as true in its
`Code.js`. The visitor-sign-in deployment omits that marker. Only the API
deployment's effective Google account can open **Admin view** on the standalone
checklist. The roster records sign-ins after this feature is released. Online
status expires after 150 seconds without an app check-in. Users can acknowledge
removal notices from either checklist page.

## Messaging

Messages appears beside My checklist on the login page. Both it and
`messaging.charlesmaus.com` open the same inbox for the signed-in Google
account. Send to the recipient's Google account email. Their inbox can receive
messages before their first sign-in. Messages are delivered in the app.

Publish `messaging-pages/` from the root of `main` in `quinmaus/messaging`.
When updating the shared frontend, copy `config.js`, `session.js`,
`styles.css`, `login.js` and `messaging.js` from `docs/` to
`messaging-pages/` before publishing. Keep its own `index.html` and
`CNAME`. Set the Pages custom domain to `messaging.charlesmaus.com`, add a
DNS-only Cloudflare CNAME named `messaging` pointing to `quinmaus.github.io`,
and enable Enforce HTTPS when GitHub issues its certificate.

Release the backend before the dashboard update. Use clasp to publish two
versions from the existing Apps Script project. Preserve both `/exec` URLs in
`docs/config.js`. For the visitor version, use the checked-in manifest and
`Code.js`. For the session API version, preserve its deployer execution and
public access settings, the `isChecklistApi_()` marker, and its status-only
GET handler. Include the messaging code in both versions. Redeploy each version
to its existing deployment ID.

Run `node verify-sessions.cjs` for the local API check. After publishing,
send a message using an account that already has access, then open Messaging
with a Google account that has never signed in to CM Apps. Verify the recipient
can read it from both sites and a third account cannot see it.
