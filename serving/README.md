# Now serving

People start a line at serving.charlesmaus.com (`serving-pages/`). Others join it from their phone with a link or
QR code, without an account, and see when it's their turn. This Worker, `cm-serving-api` at
serving-api.charlesmaus.com, keeps the lines. It uses none of the Apps Script storage apart from sign-in.

- **Lines:** each is one Durable Object with its settings and people. Every open page has a WebSocket, and gets a new
  view after each change. An account can have 20 lines, and a line 200 people waiting.
- **Pages:** `?open=ID` runs a line and needs its owner's account. `?line=ID` is for people in line, and `?screen=ID`
  is the big screen. Anyone with the id can open the last two.
- **Privacy:** only the owner sees names, unless they turn on names for the big screen. A phone is known by a key that
  its browser makes up, which is never sent to anyone else. Names of people who were served or left are deleted
  within two days.
- **Access:** the owner's page checks in with the session API every four minutes, so losing the app ends its control
  within six. A line stops taking people a day after its owner last had it open, and is deleted after 14 days.
  That also covers deleted accounts.
- **Waits** use the time between the last few calls. Until there are three, they use the owner's minutes per turn.
- **Phones** ring only while the page is open. The page keeps the screen on, and there are no texts or notifications.

## Test

Run `npm ci` in `document-pages` and in `serving`, then `npm test` in `serving`. It runs the Worker, the Apps Script code
and the pages together in a browser. Set `SHOTS` to a folder for screenshots.

When a file in `serving-pages/` changes, change every `?v=` for it in `index.html`.

## Release

1. This Worker: `npx wrangler deploy --config serving/wrangler.jsonc`
2. The sign-in service (`auth/`), which must know the app before anyone can sign in to it.
3. Both Apps Script deployments.
4. Once only: a Git-connected Cloudflare Pages project `cm-serving` for branch `main`, with no build command, output folder
   `serving-pages` and the domain serving.charlesmaus.com.
5. Push to `main`, then copy `appearance.js` and the new `?v=` tags to the Calendar, Checklist and Messaging repositories.
