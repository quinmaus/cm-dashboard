# Games server

The Worker at play.charlesmaus.com behind games.charlesmaus.com (`games-pages/`). It is separate from
the live-collaboration server in `live/`, and uses none of the Apps Script storage apart from sign-in.

- **Rooms:** each group game is a Durable Object named by the id in its link. `rules.js` runs the games
  here, so secret words never reach the wrong person and nobody can move out of turn. A room is
  deleted 14 days after its last move, or when its last player leaves.
- **Players:** one Durable Object per account holds the name, best scores, today's word, wins and open
  games. People in a room see names, never email addresses. Deleting an account in Administration
  doesn't reach this record. The person can clear their scores in Games.
- **Sign-in:** the page sends its CM Apps session, and the server asks the session API who it is. That
  is repeated every four minutes in a room, so losing Games ends the connection within six.
- **Guests:** anyone who opens a game's link can also play without signing in, by choosing a name. The browser
  makes up an id that stands in for the account, so they keep their place after reloading. Guests can't
  create, start or run a game, and have no player record. The host can remove them or turn them off for a game.
- **Links:** anyone who opens a game's link and signs in gets Games, as with shared files. The session API
  first checks that the room exists (`GET /room/ID` answers 204 or 404).
- **Solo games** run in the browser, so their scores are the person's own word. Unfinished ones stay on
  the device, except today's word.

`rules.js` runs every group game and lists what a game provides. `boards.js`, `chess.js` and `truths.js` hold the newer ones, and
`turns.js` what they share. Their screens are in `games-pages/group.js` and `games-pages/boards.js`. Solo games
are in `solo.js`, `arcade.js`, `puzzles.js` and `cards.js`. A new solo game with a best score also goes in `BESTS` in
`worker.js`. When a file in `games-pages/` changes, change every `?v=` for it in `index.html`.

`games-pages/words.js` is shared with the app. Its answers are in a fixed order, which picks the daily word.

## Test

    node play/test-rules.mjs
    node play/fixture.mjs
    pnpm dlx wrangler@4.173.1 dev --local --ip 127.0.0.1 --port 8794 --config play/.wrangler/local/play/wrangler.json
    node play/test.mjs

Run the last one in a second terminal. It plays every game in a browser, with a stand-in for sign-in. Name
parts to run only those: `solo`, `more`, `turns`, `tables`, `timed`, `guests`, `lies`, `busy` or `access`. `SHOTS=folder` saves screenshots, and
`PLAYWRIGHT` can point to a Playwright install other than the one in `document-pages/`.

## Release

1. The sign-in service (`auth/`), which must know the app before anyone can sign in to it.
2. This Worker: `pnpm dlx wrangler@4.173.1 deploy --config play/wrangler.jsonc`
3. Both Apps Script deployments.
4. Once only: a Git-connected Cloudflare Pages project `cm-games` for branch `main`, with no build command, output folder
   `games-pages` and the domain games.charlesmaus.com.
5. Push to `main`, then copy `appearance.js` to the Calendar, Checklist and Messaging repositories.
