# CM Apps Sites

People make simple public web pages at `sites.charlesmaus.com` (`sites-pages/`). This Worker stores
them and shows the published ones at `pages.charlesmaus.com/address`.

- Public pages have their own address and run no scripts. A page is a list of known sections, never
  HTML: `sites-pages/page.js` checks what is saved and escapes what is shown, for the preview and the
  Worker. The Content Security Policy also blocks scripts, forms and frames. Keep it that way: every
  charlesmaus.com address is related to the signed-in apps, so a page that could run code would be a risk.
- Only `sites.charlesmaus.com` can call `/api`. Each request carries the Sites session, which the
  Apps Script session API checks (its answer is kept for up to 100 seconds).
- Drafts and their pictures are private. Publishing copies the draft. Pictures are public only while
  a published page shows them, though a browser may keep one for up to 5 minutes.
- A page can need a password. Visitors get a plain form that shows nothing about the page, and a cookie
  that opens it for 7 days or until the password changes. The page, its pictures and its link preview all
  need it. Only a salted PBKDF2 hash is stored. Ten wrong tries in 10 minutes stop one visitor, and 200
  stop everyone on that page. That form is the only one allowed on this address.
- A page can be shared with certain people, by Google address, and the owner of CM Apps can also share
  one with administrator levels. The visitor signs in at `signin.charlesmaus.com/visit`, which sends them
  back with a ticket for the browser that asked. A CM Apps sign-in is used if there is one; otherwise
  Google is asked, no account is made, and the visit lasts a day. Through the `SIGNIN` service binding the
  Worker asks which levels the visitor holds and whether they are blocked, and keeps the answer for 5
  minutes. If that can't be checked, the page stays shut. Each level counts alone, a mix counts as each of
  its levels, and the person who made the page can always open it.
- Taking a page down keeps its address reserved for that person. Deleting it frees the address.
- The owner of CM Apps sees every published page in Sites and can take one down. Banning or deleting
  an account doesn't take its pages down, so do that there too.
- QR codes for links and pages hold a short `pages.charlesmaus.com/q/` address that sends people on, so
  scans can be counted and the code can lead somewhere else after it's printed. Only totals per day are kept,
  for 30 days, and nothing about who scanned. Link previews don't count. Deleting a code breaks printed
  copies. The owner of CM Apps sees every code and can turn one off, since a code can lead to any site.
  Wi-Fi codes are made in the browser (`sites-pages/codes.js`) and never sent here.
- Everything is in one Durable Object. Limits: 20 pages and 50 QR codes per person, 40 sections and 30 pictures per
  page. Pictures are shrunk in the browser, which also removes where and when they were taken.

`sites-pages/qrcode.js` is an unchanged copy of `dist/qrcode.mjs` from qrcode-generator 2.0.4 (MIT). Keep files
in `sites-pages/` itself, because `sites.charlesmaus.com` doesn't serve subfolders.

To add a kind of section, add it to `SECTIONS` and `DRAW` in `sites-pages/page.js`. The editor builds
its form from that list.

## Release order

1. This Worker: `npx wrangler deploy --config sites/wrangler.jsonc`. It creates `pages.charlesmaus.com`.
   A later change to `sites-pages/page.js` needs this again as well as a push.
2. The sign-in service (`auth/`), then both Apps Script deployments.
3. The `cm-sites` Pages project and `sites.charlesmaus.com`, with `sites-pages` in the build command.
4. Push to main, and copy `appearance.js` to the cal, checklist and messaging repositories.

## Tests

`npm ci` and `npm test` here, with Playwright installed. It runs the real Worker, Apps Script code and app.

For a later change, publish what it touches in this order: the session API, `auth/`, this Worker, then main.
An older Worker ignores sharing it doesn't know, so the page would be public while its owner thinks it is
protected. For the same reason, don't roll this Worker back to a version from before passwords.
