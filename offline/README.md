# Offline mode

Document, Presentation and Spreadsheet open and work without internet after they have been
opened online once in that browser. Shared live files and the phone remote still need internet.

- `build.js` is a Vite plugin. It writes `assets/sw.js` with the list of files each build needs.
- `sw.js` keeps those program files on the device, and replaces them after a release. It never
  stores documents or account data. Browsers set to save data skip it.
- `client.js` runs in the page. It decides who may open the app offline, notices when the
  connection drops or returns, and sends waiting files to Google Drive.

## Who can open it offline

The sign-in service (`auth/worker.js`) sets the `cm-device` cookie for charlesmaus.com when an
app gets its session. It lasts as long as the sign-in, at most 30 days, and is removed when
someone signs out of any CM app. An editor opens offline only if the cookie matches the account
that last opened it here. Signing out offline is finished with the service later. Offline
opening protects nothing by itself: drafts were already stored unencrypted in the browser.

Losing the connection never closes an open editor. When CM Apps answers that access has ended,
the editor saves the draft on the device and closes.

## Catching up

- Document: linked drafts with syncing on, and drafts marked "Save to Google Drive when online",
  are sent after reconnecting and each time the app opens. The Google Doc is always replaced.
- Presentation and Spreadsheet: a draft's `queued` value is `copy` or `original`. An original that
  changed in Google Drive is not replaced, and the person is told to save a copy.
- The tab with a draft open sends it. Closed drafts are sent by one tab, using Web Locks.

## Release

1. Deploy `auth/worker.js` first (see `auth/README.md`). Without the cookie, the editors work as
   before but don't open offline.
2. Push to main. The router Workers need no change.

Test with Chrome: build each app, then `node offline/test.mjs document` (or `presentation`,
`spreadsheet`).
