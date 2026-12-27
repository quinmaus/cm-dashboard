# CM Apps Podcast

People make podcasts at `podcast.charlesmaus.com` (`podcast-pages/`). This Worker stores them and shows the
published ones at `listen.charlesmaus.com/address`, with a page for each episode and a feed for podcast apps at
`/address/feed.xml`.

- Public pages have their own address and run no scripts. `podcast-pages/show.js` checks what is saved and escapes
  what is shown, for the preview, the pages and the feed. The Content Security Policy also blocks scripts, forms and
  frames. Keep it that way: every charlesmaus.com address is related to the signed-in apps, so a page that could
  run code would be a risk.
- Only `podcast.charlesmaus.com` can call `/api` and `/upload`. Each request carries the Podcast session, which the
  Apps Script session API checks (its answer is kept for up to 100 seconds).
- Drafts, their covers and their sounds are private. A sound is public only while its episode and podcast are. The
  person who made it listens to a draft with a signed link that lasts 6 hours.
- Episodes are MP3 or M4A, checked by their first bytes. They are never changed. The app sends them in 4 MB parts.
- Each sound is its own Durable Object, stored in 1 MB rows and read one row at a time. `Directory` holds
  everything else. A thrown away sound goes into `trash` first, and is tried again until it is really erased.
- Every app on this Cloudflare account shares its Durable Object storage: 5 GB on the free plan. So Podcast stops at
  1 GB for everyone (`EVERYONE`), 200 MB for each person and 100 MB for each sound (`LIMITS`). If it needs more,
  move the sounds to R2, which has to be turned on in the Cloudflare dashboard first.
- Plays are counted when a sound is asked for from its start, once an hour for each listener. Only totals per day
  are stored, for 30 days, and nothing about who listened. Podcast apps that download episodes count too.
- "Let search engines and podcast apps list this podcast" is off to start with. Off means `noindex` on the pages and
  `itunes:block` in the feed. The feed still works for anyone who has its link.
- Taking a podcast down keeps its address reserved for that person. Deleting it frees the address.
- The owner of CM Apps sees every published podcast in Podcast and can take one down. Banning or deleting an
  account doesn't take its podcasts down, so do that there too.

## Release order

1. The session API, then the sign-in service (`auth/`).
2. This Worker: `npx wrangler deploy --config podcast/wrangler.jsonc`. It creates `listen.charlesmaus.com`.
   A later change to `podcast-pages/show.js` needs this again as well as a push.
3. The `cm-podcast-app` Pages project and `podcast.charlesmaus.com`. It has no build command and publishes
   `podcast-pages` as it is.
4. Push to main, and copy `appearance.js` to the cal, checklist and messaging repositories.

## Tests

`npm ci` and `npm test` here, with Playwright and ffmpeg installed. It runs the real Worker, Apps Script code and
app, with a stand-in for Audio studio. `node verify-audio.mjs Podcast` in the folder above checks Audio studio's side.
