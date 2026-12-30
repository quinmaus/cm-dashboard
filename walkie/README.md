# Walkie-talkie server

The Worker at walkie-api.charlesmaus.com behind walkie.charlesmaus.com (`walkie-pages/`). It uses none of the
Apps Script storage apart from sign-in.

- **Channels:** each one is a Durable Object, named by the id in its link or by its Group Space. A channel is
  deleted 90 days after anyone last used it. Up to 40 devices can be on one at a time.
- **People:** one Durable Object per account holds the name they chose and the channels they joined from links.
  Others see names, never email addresses. Deleting an account in Administration doesn't reach this record.
- **Turns:** one person talks at a time, for up to a minute. Someone who goes quiet for four seconds, because
  their connection dropped, loses the turn.
- **Sound:** 16,000 samples a second, squeezed to about 8 KB a second in a format every browser can handle
  (`walkie-pages/sound.js`). The server passes each tenth of a second on as it arrives.
- **Playing again:** the last 30 messages stay for 24 hours, at most about 15 MB a channel and
  100 MB for all channels together (`SAVED_LIMIT`). When that is full, voices still get through but aren't kept. People can delete
  their own, and the owner can delete any or turn this off.
- **Sign-in:** the page sends its CM Apps session, and the server asks the session API who it is, again every
  four minutes. Losing Walkie-talkie or a Group Space ends the connection within six.
- **Links:** anyone who opens a channel's link and signs in gets Walkie-talkie, as with shared files. Its owner can
  also let in guests without an account, who choose a name. Guests are off at first. A removed guest can come
  back from another browser until the owner turns guests off.
- **Group Spaces:** each has a channel for its members only (`walkie-space` in the session API).

Phones only hear a channel while its page is open and the screen is on, so the page keeps the screen on.

## Test

`npm ci` and `npm test` here, with Playwright installed. `node test.mjs server` or `node test.mjs pages` runs one
part, and `SHOTS=folder` saves pictures. `verify-sessions.cjs` checks who may join.

## Release

1. The sign-in service (`auth/`), which must know the app before anyone can sign in to it.
2. This Worker: `npx wrangler deploy --config walkie/wrangler.jsonc`
3. Both Apps Script deployments.
4. Once only: a Git-connected Cloudflare Pages project `cm-walkie` for branch `main`, with no build command, output
   folder `walkie-pages` and the domain walkie.charlesmaus.com.
5. Push to `main`, then copy `appearance.js` to the Calendar, Checklist and Messaging repositories.
