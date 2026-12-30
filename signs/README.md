# Digital signs

People make signs (slides, menus, notices, pictures) at signs.charlesmaus.com (`signs-pages/`) and choose which screens
show them. A screen is any browser that opens signs.charlesmaus.com/tv. It shows a code, and the owner types that code
in the app to connect it. The Worker here, `cm-signs-api` at signs-api.charlesmaus.com, keeps everything. It uses none
of the Apps Script storage apart from sign-in.

- **Studio:** one Durable Object per account, with its signs, pictures, screens and current notice. Each screen has a
  WebSocket to it and gets its whole list after every change. An account can have 60 signs and 20 screens.
- **Front:** one Durable Object that gives new screens their codes and adds up everyone's pictures.
- **Pictures:** the app shrinks them to 1 MB or less. All of them together stop at `PICTURES_MB` in `wrangler.jsonc`,
  and one account at 40 MB (`ACCOUNT_PICTURES`). Pictures that no sign uses are deleted a day later, the next time a sign
  is saved or deleted. Anyone who has a picture's long random address can open it.
- **Screens** need no account. Each has a secret that only opens its own list, and removing the screen ends it. The
  account's email is never sent to a screen. When a sign shows depends on the screen's own clock.
- **Without internet** a screen keeps going through its signs. They and their pictures are saved on it, and `sw.js` lets
  the page start again offline. It loads a newer version of itself around 4 AM.
- **Losing access** to the app ends editing within a minute or so. Screens keep showing the signs they have.
- A studio is deleted when neither its owner nor a screen has used it for a year.
- `draw.js`, `sign.css`, `tv.js` and `tv.css` also run in old TV browsers, so they avoid newer features.

## Test

Run `npm ci` in `document-pages` and in `signs`, then `npm test` in `signs`. It runs the Worker, the Apps Script code and
the pages together in a browser. Set `SHOTS` to a folder for screenshots.

When a file in `signs-pages/` changes, change every `?v=` for it in `index.html`, `tv.html` and `sw.js`. When a file
that `sw.js` lists changes, also change the name of its cache.

## Release

1. This Worker: `npx wrangler deploy --config signs/wrangler.jsonc`
2. The sign-in service (`auth/`), which must know the app before anyone can sign in to it.
3. Both Apps Script deployments.
4. Once only: a Git-connected Cloudflare Pages project `cm-signs` for branch `main`, with no build command, output folder
   `signs-pages` and the domain signs.charlesmaus.com.
5. Push to `main`, then copy `appearance.js` and the new `?v=` tags to the Calendar, Checklist and Messaging repositories.
