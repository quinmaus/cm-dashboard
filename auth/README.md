# CM Apps shared sign-in

`signin.charlesmaus.com` signs people in with Google once for every CM Apps
site in a browser. It asks for the Google permissions their apps use at the
same time, so Drive, Calendar and Gmail need no separate connection.

- The browser keeps an HttpOnly cookie for up to 30 days. Signing out of one
  app ends the shared sign-in and every app session that came from it.
- Each site asks the service for its own CM Apps session, which the Apps
  Script API issues for up to 8 hours and the site renews by itself.
- A second cookie, `cm-device`, lets the three editors open without internet while the browser is
  signed in. It holds a code for the account and can't sign anyone in (see `offline/README.md`).
- Google refresh tokens are encrypted (AES-GCM) in one Durable Object per
  account, and erased after 180 days without use. Sites receive access tokens
  for their own permission only, for about an hour.
- `/visit` tells Sites who is opening a page that is shared with certain people (see `sites/README.md`).
- Declining a permission still signs the person in. The app that needs it
  shows one button to allow it.

| Permission | Asked when the person has |
| --- | --- |
| drive.file | Document, Spreadsheet, Presentation, or administrator level 4 |
| drive.file | Flashcards, only after choosing Google Doc in it |
| calendar.events.owned | Calendar |
| gmail.send | Messages without Email |
| gmail.modify | Email |

`google-drive.js` is the Drive connection shared by the three editors.
`docs/session.js` is the sign-in client. Copy it unchanged to every
`*-pages` folder and to the cal, checklist and messaging repositories.

## Setup, once

1. In Google Cloud, open the existing OAuth web client and add the redirect
   address `https://signin.charlesmaus.com/callback`. Create a client secret.
   List the four permissions above, `openid` and `email` under Data access.
   Publish the app (In production), otherwise Google ends each permission
   after 7 days.
2. Generate two random keys of 64 hexadecimal characters. Set the secrets from
   this folder with `npx wrangler secret put NAME`: `CLIENT_SECRET`,
   `SIGNING_KEY` and `TOKEN_KEY`. Apps Script needs no key: it asks
   `/verify` whether a request came from this service. Losing `TOKEN_KEY`
   means everyone allows Google access again.

## Release order

1. Deploy this Worker: `npx wrangler deploy --config auth/wrangler.jsonc`.
2. Publish the Apps Script session API.
3. Push the frontends to main, and copy the updated files to the cal,
   checklist and messaging repositories.

To roll back, revert the frontends. The earlier sign-in still works.

## Tests

`node verify-sessions.cjs` covers the Apps Script side. For the whole sign-in
in Chrome with a stand-in for Google, run `npm ci` and `npm run build` in
document-pages, then `npm ci` and `npm test` here. Set `CHROME` to a browser
path if Chrome is not installed.
