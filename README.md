# CM Apps Login

## Chrome Quick Add

In Chrome, open `chrome://extensions`, enable Developer mode, click Load
unpacked and choose the `chrome-extension` folder. Pin CM Apps Quick Add
from the Extensions menu. Keep the folder in place while installed.

Click the green plus to open the existing Quick Add form. Keep a signed-in
Apps tab open to reuse its session, or sign in in the new window. Click
again to return to a draft or start another entry after saving. If Chrome
blocks the popup, the form opens in the signed-in dashboard tab.

The extension uses scripting access on login.charlesmaus.com to open the
form and focus existing drafts. It does not read credentials or form values.
Run `node verify-extension.cjs` to check the manifest and simulated toolbar clicks.

## Publishing CM Apps from GitHub

Push frontend changes to `main` in the repository listed below. Each site uses
its existing subdomain under `charlesmaus.com`.

| Subdomain | GitHub repository | Published folder |
| --- | --- | --- |
| login | quinmaus/cm-dashboard | docs/ |
| presentation | quinmaus/cm-dashboard | presentation-pages/ |
| spreadsheet | quinmaus/cm-dashboard | spreadsheet-pages/ |
| document | quinmaus/cm-dashboard | document-pages/ |
| cal | quinmaus/cal | repository root |
| checklist | quinmaus/checklist | repository root |
| messaging | quinmaus/messaging | repository root |
| email | quinmaus/cm-dashboard | email-pages/ |
| inventory | quinmaus/cm-dashboard | inventory-pages/ |
| checkout | quinmaus/cm-dashboard | checkout-pages/ |
| shop | quinmaus/cm-dashboard | shop-pages/ |
| cars | quinmaus/cm-dashboard | cars-pages/ |
| drop | quinmaus/cm-dashboard | drop-pages/ |
| money | quinmaus/cm-dashboard | money-pages/ |
| notes | quinmaus/cm-dashboard | notes-pages/ |
| meetings | quinmaus/cm-dashboard | meetings-pages/ |
| flashcards | quinmaus/cm-dashboard | flashcards-pages/ |
| errands | quinmaus/cm-dashboard | errands-pages/ |
| recipes | quinmaus/cm-dashboard | recipes-pages/ |
| focus | quinmaus/cm-dashboard | focus-pages/ |
| projects | quinmaus/cm-dashboard | projects-pages/ |
| resume | quinmaus/cm-dashboard | resume-pages/ |
| countdowns | quinmaus/cm-dashboard | countdowns-pages/ |
| guestbook | quinmaus/cm-dashboard | guestbook-pages/ |
| memories | quinmaus/cm-dashboard | memories-pages/ |
| citations | quinmaus/cm-dashboard | citations-pages/ |
| games | quinmaus/cm-dashboard | games-pages/ |
| albums | quinmaus/cm-dashboard | albums-pages/ |
| songs | quinmaus/cm-dashboard | songs-pages/ |
| scoreboard | quinmaus/cm-dashboard | scoreboard-pages/ |
| serving | quinmaus/cm-dashboard | serving-pages/ |
| booth | quinmaus/cm-dashboard | booth-pages/ |
| motivation | quinmaus/cm-dashboard | motivation-pages/ |
| walkie | quinmaus/cm-dashboard | walkie-pages/ |
| schedule | quinmaus/cm-dashboard | schedule-pages/ |
| kiosk | quinmaus/cm-dashboard | kiosk-pages/ |
| signs | quinmaus/cm-dashboard | signs-pages/ |
| forms | quinmaus/cm-dashboard | forms-pages/ |
| boxoffice | quinmaus/cm-dashboard | boxoffice-pages/ |
| school | quinmaus/cm-dashboard | school-pages/ |
| sites | quinmaus/cm-dashboard | sites-pages/ |
| diagrams | quinmaus/cm-dashboard | diagrams-pages/ |
| pdf | quinmaus/cm-dashboard | pdf-pages/ |
| convert | quinmaus/cm-dashboard | convert-pages/ |
| scanner | quinmaus/cm-dashboard | scanner-pages/ |
| compare | quinmaus/cm-dashboard | compare-pages/ |
| photo | quinmaus/cm-dashboard | photo-pages/ |
| palettes | quinmaus/cm-dashboard | palettes-pages/ |
| video | quinmaus/cm-dashboard | video-pages/ |
| audio | quinmaus/cm-dashboard | audio-pages/ |
| podcast | quinmaus/cm-dashboard | podcast-pages/ |
| beats | quinmaus/cm-dashboard | beats-pages/ |

Login, Calendar, Checklist and Messaging use GitHub Pages.
Document, Spreadsheet and Presentation each have a Git-connected Cloudflare Pages
project (cm-document, cm-spreadsheet and cm-presentation). Each project runs
npm run build from the app folder above and publishes dist. The custom domains
route to those production builds. Push changes to main to release them.
Only changes to the routing code or domain configuration require running
pnpm dlx wrangler@4.173.1 deploy --config deployment/wrangler-APP.jsonc
with APP replaced by the editor name.

For Email, Inventory, Focus, Money, Notes, Flashcards, Home & Errands, Motivation, Schedule, Forms, Sites, Diagrams, Citations and School, Cloudflare Pages
project `cm-apps-github` watches `quinmaus/cm-dashboard` and publishes
`dist` using the following build command.

```sh
mkdir -p dist && cp -R email-pages inventory-pages focus-pages money-pages notes-pages flashcards-pages errands-pages motivation-pages schedule-pages forms-pages sites-pages diagrams-pages citations-pages school-pages dist/
```

Each existing Cloudflare domain serves its folder through the Pages worker in
`deployment/pages-router.js`. Keep public assets at the folder root. The
worker only forwards static paths and uses the bundled snapshot if the build
host is unavailable. Check for the `X-CM-Source: cm-apps-github` response
header to verify the live source. Revert a frontend commit on GitHub to roll
back. A direct upload to an individual project would replace its worker.

Only when changing the router or refreshing its fallback, use PowerShell 7
and an authenticated Wrangler session to run
`./deployment/route-pages.ps1 -Site schedule` (substitute the site name).
Verify the preview, then repeat with `-Branch main`. The Files gateway
and Apps Script backend have separate release processes.

Now serving has its own Git-connected project too: `cm-serving` publishes `serving-pages` at serving.charlesmaus.com.
Digital signs has its own Git-connected project too: `cm-signs` publishes `signs-pages` at signs.charlesmaus.com.
Games has its own Git-connected project, `cm-games`. It has no build command and publishes
`games-pages` as it is, at games.charlesmaus.com. Push changes to `main` to release them.
PDF tools works the same way: `cm-pdf` publishes `pdf-pages` at pdf.charlesmaus.com.
File converter does too: `cm-convert` publishes `convert-pages` at convert.charlesmaus.com.
Projects does too: `cm-projects` publishes `projects-pages` at projects.charlesmaus.com.
So does Countdowns: `cm-countdowns` publishes `countdowns-pages` at countdowns.charlesmaus.com.
Guest book does too: `cm-guestbook` publishes `guestbook-pages` at guestbook.charlesmaus.com.
Memory jar does too: `cm-memories` publishes `memories-pages` at memories.charlesmaus.com.
Video does too: `cm-video` publishes `video-pages` at video.charlesmaus.com.
Scanner does too: `cm-scanner` publishes `scanner-pages` at scanner.charlesmaus.com.
So does Compare: `cm-compare` publishes `compare-pages` at compare.charlesmaus.com.
Photo editor does too: `cm-photo` publishes `photo-pages` at photo.charlesmaus.com.
Color palettes does too: `cm-palettes` publishes `palettes-pages` at palettes.charlesmaus.com.
So does Audio studio: `cm-audio` publishes `audio-pages` at audio.charlesmaus.com.
Podcast does too: `cm-podcast-app` publishes `podcast-pages` at podcast.charlesmaus.com.
Beat maker does too: `cm-beats` publishes `beats-pages` at beats.charlesmaus.com.
Car care does too: `cm-cars` publishes `cars-pages` at cars.charlesmaus.com.
Checkout does too: `cm-checkout` publishes `checkout-pages` at checkout.charlesmaus.com.
So does File drop: `cm-drop` publishes `drop-pages` at drop.charlesmaus.com.
Kiosk does too: `cm-kiosk` publishes `kiosk-pages` at kiosk.charlesmaus.com.
Scoreboard does too: `cm-scoreboard` publishes `scoreboard-pages` at scoreboard.charlesmaus.com.
Resume builder does too: `cm-resume` publishes `resume-pages` at resume.charlesmaus.com.
Meeting notes does too: `cm-meetings` publishes `meetings-pages` at meetings.charlesmaus.com.
So does Shop: `cm-shop` publishes `shop-pages` at shop.charlesmaus.com.
Box office does too: `cm-boxoffice` publishes `boxoffice-pages` at boxoffice.charlesmaus.com.
Letters to file does too: `cm-letters` publishes `letters-pages` at letters.charlesmaus.com.
Song requests does too: `cm-songs` publishes `songs-pages` at songs.charlesmaus.com.
And so does Recipes & Meals: `cm-recipes` publishes `recipes-pages` at recipes.charlesmaus.com.

## Games

`games-pages/` is the app and `play/` is its server, a separate Worker at play.charlesmaus.com that
runs group games and keeps scores. See `play/README.md` for how it works, testing and release.

## Now serving

`serving-pages/` is the app and `serving/` is its server, a separate Worker at serving-api.charlesmaus.com that
keeps the lines. People join a line without an account. See `serving/README.md` for how it works, testing and release.

## Walkie-talkie

`walkie-pages/` is the app and `walkie/` is its server, a separate Worker at walkie-api.charlesmaus.com that
keeps channels and passes voices along. See `walkie/README.md` for how it works, testing and release.
`cm-walkie` publishes `walkie-pages` at walkie.charlesmaus.com, the same way as Games.

## Digital signs

`signs-pages/` is the app and `signs/` is its server, a separate Worker at signs-api.charlesmaus.com that keeps the
signs and feeds the screens. Screens open signs.charlesmaus.com/tv without an account. See `signs/README.md` for how
it works, testing and release.

## Administrator permissions

`platformAdmin_` in `apps-script/PlatformAdmin.js` decides what each level can do, `docs/admin.js`
shows only what the level allows, and `levelPermissions` there describes it. The permissions table
in `verify-sessions.cjs` checks every level against every action, so change all three together.

## Administrator specialty levels

Specialty levels are the ones outside Levels 1 to 4: Invitation reviewer (-1), Layout
manager (-2) and App administrator (-4, with the chosen apps in `adminApps` in the account).
Mix (-3) gives one person two or more of them. To add another, use -5 or lower, then update both lists: `PLATFORM_SPECIALTIES` and the checks at the top of
`platformAdmin_` in `apps-script/PlatformAdmin.js` (including the lowest level that the
`platform-admin-role` action accepts), and `specialties`, `mySpecialties`, `roleName` and
`levelPermissions` in `docs/admin.js`, and add its name to `PLATFORM_LEVEL_NAMES` in
`apps-script/PlatformAdmin.js`, which Sites uses for sharing. If the level has a guide page, add it to `guides` in `docs/admin.js`. Mix then offers it without further changes.

## Sites

People make public web pages in Sites. The pages are stored and shown by a separate Worker at
`pages.charlesmaus.com`. See `sites/README.md` for its safety rules and release order.

## Forms

People with the Forms invitation build surveys, sign-ups and quizzes at forms.charlesmaus.com. Anyone
with a form's link can answer it without an account. Forms and answers live in their own Worker,
`forms/` (cm-forms-api at forms-api.charlesmaus.com), because Apps Script has 500 KB for every app.
Each form is one Durable Object, so two people can't take the same last spot. Apps Script only
confirms who is signed in, and whether a form's owner may still use Forms (`apps-script/Forms.js`).
Turning Forms off, or taking it away from the owner, closes their forms to the public within a
minute. Deleting an account erases its forms within a day. "One answer per person" goes by browser.
Answers can be saved to a Google Sheet, which Spreadsheet opens from `?sheet=<id>`.

Release: the Worker (`npx wrangler deploy --config forms/wrangler.jsonc`), the sign-in service
(`auth/`), the session API, then the frontends. A new site also needs the cm-forms Pages project
with its router, the domain, and `forms-pages` in the build command above. Test with `npm ci` and
`npm test` in `forms/`.

## Kiosk

People with the Kiosk invitation set up kiosks at kiosk.charlesmaus.com: a welcome screen for an iPad with a
sign-in desk, notices, and pages from Forms and Sites. Kiosks and visitor lists live in their own Worker,
`kiosk/` (cm-kiosk-api at kiosk-api.charlesmaus.com), one Durable Object for each kiosk. Apps Script only
confirms who is signed in, and whether a kiosk's owner may still use Kiosk (`apps-script/Kiosk.js`). Turning
Kiosk off, or taking it away from the owner, stops their kiosks within a minute. Deleting an account erases
its kiosks within a day.

The iPad needs no account. Its link carries the kiosk's key after the `#`, and leaves the address bar once the
kiosk starts. The key can sign people in and out, but never opens the visitor list. Signing out needs the whole
name, so visitors can't look up who is here. The staff PIN is checked only by the Worker, with five tries in
five minutes. Without a connection, sign-ins wait on the iPad and are sent later. Someone who forgot to sign out
stops counting as here after 16 hours. Visits are erased after the number of days the owner chose. A web page
can't stop people from leaving the browser, so the app explains how to turn on Guided Access.

An inventory station is a page where people enter their user number and PIN, then check things out and in, or add,
move and remove items in the kiosk owner's Home Inventory (`kiosk-pages/station.js`, `apps-script/Station.js`). The
Worker counts wrong PINs, five for each number and 40 in all in five minutes, and keeps the sessions; Apps Script
trusts the person it names. Only someone signed in there can read the items and the people's names. Every change has
an `op` id, so sending it again counts once. `camera.js` is Home Inventory's plus a button for the front camera, and
`zxing.js` and `zxing_reader.wasm` are the same files. An iPad that was already running has to be reloaded once to
get a new kind of page. `kiosk-pages/manage.js` is the rest of Inventory Control: what the Home Inventory website can do,
sent as `manage` with the same actions as there. When Home Inventory gets something new, add it there too. Receipt and
maintenance links stay on the website. Changes to items and places from a station are in the history, with who made them.
`labels.js` is the same file as in `inventory-pages/`. People with Inventory Control can also add, change and delete
everyone who uses the station (`person`), except that someone always keeps Inventory Control. Everyone else can change only
their own user number and PIN (`me`), with their current PIN, whose wrong tries the Worker counts too.

`kiosk-pages/index.html` lets only Forms and Sites open in a frame. Forms gets `&kiosk=1`, which remembers nothing
between visitors and tells the kiosk when someone is typing or done. Sites allows the frame for pages without a
password or a list of people. Limits: 20 kiosks per person, 8 pages and 20,000 visits per kiosk.

Release: the Kiosk Worker (`npx wrangler deploy --config kiosk/wrangler.jsonc`), the Sites Worker, the session
API, the sign-in page, the sign-in service (`auth/`), then the frontends and the `cm-kiosk` Pages project. Test
with `npm ci` and `npm test` in `kiosk/`, with Playwright installed.

## Box office

People with the Box office invitation make events at boxoffice.charlesmaus.com, and anyone with an event's
link takes free tickets without an account. There are no payments. Events, guests and tickets live in their
own Worker, `boxoffice/` (cm-boxoffice-api at boxoffice-api.charlesmaus.com). Each event is one Durable
Object, so tickets can't be oversold or used twice. Apps Script only confirms who is signed in, and whether
the event's owner may still use Box office (`apps-script/BoxOffice.js`). Turning Box office off, or taking it
away from the owner, closes their events, tickets and doors within a minute. Deleting an account erases its
events within a day.

A guest's tickets belong to a random key that their browser keeps; the ticket link carries it after the `#`,
which browsers never send to a server. The door link carries the event's door key the same way, needs no
account, and shows names but not email addresses. The door page keeps the guest list in memory, so without a
connection it checks tickets against that list and sends the check-ins later. Two doors that are both offline
can each let in the same ticket; the page says so when they reconnect. A ticket's QR code holds only its
10-character code. Event times are kept as the clock at the event shows them, with its time zone.

`boxoffice-pages/qrcode.js` is the copy from Sites, and `jsqr.js` is jsQR 1.4.0 (Apache 2.0), used where the
browser can't read QR codes itself, such as on an iPhone. Limits: 100 events per person, 2,000 tickets per event.

Release: the Worker (`npx wrangler deploy --config boxoffice/wrangler.jsonc`), the session API,
the sign-in service (`auth/`), then the frontends and the `cm-boxoffice` Pages project. Test with
`npm ci` and `npm test` in `boxoffice/`, with Playwright installed.

## Scoreboard

People with the Scoreboard invitation keep score at scoreboard.charlesmaus.com. A TV opens `/tv`, where someone types
the scoreboard's 6-digit code, or `?screen=<id>` directly. Anyone with that link can watch. `?help=<id>#<secret>`
lets someone keep score without an account. The owner can turn that link off and get a new one.

Scoreboards live in their own Worker, `scoreboard/` (cm-scoreboard-api at scoreboard-api.charlesmaus.com). Each one is
a Durable Object that tells every open page about each tap over a WebSocket. `scoreboard-pages/rules.js` holds the
rules of every game. The Worker and the scorekeeper's page both use it, so a tap shows right away and counts the same
on the service. Every tap has its own id. The page keeps taps made without a connection and sends them again later,
and the Worker counts each id once. Undo goes back through the last 100 taps, but not past a change of settings.
Clocks aren't sent every second: pages get the time a clock was started and count from there.

Apps Script only confirms who is signed in and whether an owner may still use the app (`apps-script/Scoreboard.js`).
Turning Scoreboard off, or taking it away from the owner, stops new TVs and helpers within a minute. Pages that are
already open stay until they reconnect. Deleting an account erases its scoreboards within a day. An account can have
50 scoreboards, and each can have 40 players or teams and 1,000 open pages.

Release: the session API and sign-in page, the sign-in service (`auth/`), the Worker
(`npx wrangler deploy --config scoreboard/wrangler.jsonc`), then the frontends. Test with `npm ci` and `npm test` in
`scoreboard/`.

## Guest book

People with the Guest book invitation make books at guestbook.charlesmaus.com. Guests sign them at
guestbook.charlesmaus.com/sign/?book=<id>, usually on a shared iPad, without an account: a note, a drawing or
a voice message. Books and pages live in their own Worker, `guestbook/` (cm-guestbook-api at
guestbook-api.charlesmaus.com), with one Durable Object for each book. Apps Script only confirms who is signed
in, and whether a book's owner may still use Guest book (`apps-script/GuestBook.js`). Turning Guest book off, or
taking it away from the owner, closes their books within a minute. Deleting an account erases its books within a day.

`guestbook-pages/sign/` leaves out the shared menu and announcements, because the iPad may be signed in to the
owner's account. A signed page is stored on the device first (`waiting.js`) and sent with its own key, so a lost
connection neither loses a page nor adds it twice. Pages still waiting when a book is closed stay on the device
until it opens again. Drawings are stored as strokes, never as uploaded pictures. Ink colors are stored by their
position in `inks` in `book.js`, so only add new ones at the end, and raise `INKS` in `guestbook/model.js` too.

Limits: 50 books per person, 1,000 pages and 100 MB per book, and 2 minutes per voice message (about 1 MB). All
books of everyone together may hold 250 MB, because every app shares the account's storage allowance. That is
`TOTAL_MB` in `guestbook/wrangler.jsonc`; raise it there and redeploy the Worker.

Release: the Worker (`npx wrangler deploy --config guestbook/wrangler.jsonc`), the session API, the sign-in
page, the sign-in service (`auth/`), then the frontends and the `cm-guestbook` Pages project. Test with
`npm ci` and `npm test` in `guestbook/`, with Playwright installed.

## Song requests

People with the Song requests invitation run events at songs.charlesmaus.com. Guests open `?event=<id>` from a
QR code, without an account, to ask for songs and vote. `?screen=<id>` is the page for a TV. The app keeps the
list and doesn't play music.

Events live in their own Worker, `songs/` (cm-songs-api at songs-api.charlesmaus.com). Each event is one Durable
Object, which holds its songs and votes and tells every open page about changes over a WebSocket, at most once
a second. `songs/model.js` decides when two ways of typing a song are the same one. Guests never get anyone's
name or note; only the DJ's page does. Apps Script only confirms who is signed in and whether an event's owner may
still use the app (`apps-script/Songs.js`). Turning Song requests off, or taking it away from the owner, stops
requests within a minute. Deleting an account erases its events within a day.

Votes and blocks go by browser, so someone who clears their browser counts as a new guest. The setting that holds
songs for the DJ's OK is the answer to serious misuse. An event holds 300 waiting songs, 1,500 songs in all and
1,000 open pages, and an account can have 50 events.

Release: the session API and sign-in page, the sign-in service (`auth/`), the Worker
(`npx wrangler deploy --config songs/wrangler.jsonc`), then the frontends. Test with `npm ci` and `npm test` in `songs/`.

## File drop

People with the File drop invitation make links at drop.charlesmaus.com. Anyone with a link can send files
without an account, and never sees what others sent. A link can have a password, instructions and a closing
date. The owner downloads files or saves them to a "File drop" folder in their own Google Drive.

Files wait in their own Worker, `drop/` (cm-drop-api at drop-api.charlesmaus.com), for 30 days after they
arrive. Each account has one Durable Object with its links and files, so its limit can't be passed by two people
sending at once, and one more adds up what everyone's files take. Browsers send files in 1 MB pieces, so a lost
connection carries on where it stopped. An unfinished delivery is deleted after 2 hours. Files only leave
the Worker as plain bytes for the signed-in owner, and never have an address that a browser could open. They
aren't scanned for viruses; the page warns about types that can run a program.

Limits: 20 files per delivery, 30 links per person, and, in MB, `FILE_MB`, `PERSON_MB` and `TOTAL_MB` in
`drop/wrangler.jsonc`. To change those three, edit them and publish the Worker again. Everyone's apps share
5 GB on Cloudflare's free plan. Apps Script only confirms who is signed in, and whether an owner may still use File
drop (`apps-script/Drop.js`). Turning File drop off, or taking it away from the owner, closes their links within
a minute. Deleting an account erases its links and files within a day.

Release: the Worker (`npx wrangler deploy --config drop/wrangler.jsonc`), the session API, the sign-in page
(`Code.js`), the sign-in service (`auth/`), then the frontends. Test with `npm ci` and `npm test` in `drop/`.

## Layout manager

The owner, Level 4, or anyone with the Layout manager level or a mix that includes it, designs the apps in Administration: menu, look and page sections. Publishing
stores the design in the Apps Script property `platform.layout` (`apps-script/Layout.js`),
with the phone design in `platform.layout.phone` (phones use the computer design until one is
published). A design too long for one property is stored with short looks, which `layoutRead_`
turns back. Every app applies the design through `cmLayout` in `docs/appearance.js`. Copy
`docs/appearance.js` and `docs/appearance.css` unchanged to every `*-pages` folder and to
the Calendar, Checklist and Messaging repositories. A new movable section needs an entry in
`pages` in `docs/appearance.js`; a new app needs entries there and in `Layout.js`.

`menu.sections` lists the menu's sections, which open a list of apps: an `id`, a `name` and `items`.
Layout manager adds, renames, moves and removes them, so a new one needs no code. `menu.order` has the
sections' ids and every app, and sets the order inside sections too. A design without `menu.sections`
has Suite and More, from `menu.suite` (or `suiteApps` in `docs/appearance.js`), `menu.more` and
`menu.names`; Suite then sits where its first app would be and More is last. A section is hidden
until an app the person can see is in it.

Publish the session API first, then the frontends. Older frontends ignore the design.

## Launcher and side bar

The homepage is a launcher (`docs/launcher.js`): a tile for every app the person can open, built from the
menu, and a search box. An app's description, extra search words and icon are in `docs/launcher-apps.js`;
add a new app there. Apps the design hides from the menu are still in the launcher.
`docs/home-windows.js` opens Today, Files, Group Spaces and Search over the page, from `#today`, `#files`,
`#spaces` and `#search`. Each loads the first time it opens.

Each person can choose which apps are on their own side bar, separately for phones and computers. The
Script Property `sidebar.` plus a digest of their address holds the list, `theme-save` saves it, and
`theme-get` returns it as `sidebar`, or null while they use the design's menu. Names, order and sections
always come from the design. An app added later is only in the launcher for someone who has chosen.

Run `node verify-sessions.cjs` and, after `npm ci` in `document-pages`, `node auth/launcher-test.mjs`.
Release the session API first, then the frontends, including the Calendar, Checklist and Messaging
repositories (Messaging also has a copy of `docs/login.js`).

## App manager

The owner and Level 4 change one app at a time in Administration, and App administrators do the same for
their apps only. App manager shares its editor (`docs/layout-manager.js`) and storage with Layout
manager: an app's page title (`heading`), message (`notice`) and choices (`options`) sit beside its
look and sections, and its name is in `menu.names`. Saving merges that one app into the published
design on the server, so it can't change another app. Layout manager's "previous design" also goes
back past an App manager change.

To add a choice, add it to `settings` in `docs/appearance.js`, copy that file as above, and read it
in the app with `cmLayout.setting(id)`, or `cmLayout.follow(id, run)` to also apply it when a new
choice arrives. Release in the same order as Layout manager.

## Projects

Boards are in `apps-script/Projects.js`: one small Script Property per board, and one record per card in
the shared storage service. A board is private to its creator or shared with one Group Space, whose
members can all change its cards; sharing it gives them the app. Its last column holds finished cards.
Cards are also cached under the board's `version`, which every card change replaces, because open pages
check for changes every 30 seconds.

## Announcements

The owner and Level 4 send and edit announcements in Administration, up to five at once, and Level 3 can turn them off. A banner shows at the top of
every app, signed in or not, until it's turned off. Editing one keeps its id, so a popup doesn't return for people who acknowledged it. A popup shows when a signed-in person next opens
an app, until they acknowledge it; that is saved per account, so it covers every app and device.
Links are written `[words](address)`, and a bare web address becomes a link too. A popup can have one picture or GIF of up to
4 MB. It is in the storage service, which shows it to browsers at storage.charlesmaus.com/picture/ and deletes it with the
announcement; the editors allow that address in `public/_headers`. When pictures change, release the storage service first.
`apps-script/Announcements.js` stores them, and `docs/appearance.js` shows them, so copy that file and
`docs/appearance.css` as above. Release the session API first, then the frontends.

## Suggestion box

Anyone signed in to an app sends an idea or a problem with "Send a suggestion" in its menu. The owner and
Level 4 sort them in Administration. `apps-script/Suggestions.js` stores up to 100, one Script Property
each, and `docs/appearance.js` has the form, so copy that file and `docs/appearance.css` as above. The
form accepts the apps in `PLATFORM_APPS`, so a new app needs nothing more here. Release the session API
first, then the frontends.

## Shared storage

Script Properties hold about 500 KB for every app together, 9 KB per value. Apps with bulkier records
use the storage service in `storage/` instead, a Cloudflare Worker at storage.charlesmaus.com.
Except for announcement pictures, only the session API calls it, through `cloudStore_()` in `apps-script/Storage.js`, after its own
access checks. It works like `getScriptProperties()`, except that `getProperties` needs prefixes, and
`update` changes several records together or not at all. A value can be up to 1 MB. Start keys with the
app's name and a dot, and add the app's prefix to the `cloudStore_` line in
`platformDeletePrivateData_`. Pages that only include another app's records, such as Today, should
catch errors from it and leave those records out.

The session API makes its own key (`storage.key` in Script Properties). The service asks the session
API to confirm a key it hasn't seen, so there is nothing to copy by hand.

If Script Properties are ever full, sign-ins are kept in the cache for up to six hours, and the owner
can still open Administration and export the activity log to make room. The owner sees how full they
are under CM Apps availability.

Run `node verify-sessions.cjs` and, after `npm ci` in `auth`, `node storage/test.mjs`. Release with
`npx wrangler deploy --config storage/wrangler.jsonc` before the session API.

## Flashcards

`apps-script/Flashcards.js` keeps each account's decks in the storage service (see Shared storage),
up to 40 decks of 200 cards. Study results wait in the browser
until they are saved. `flashcards-pages/make-cards.js` turns text, notes, Word files and Google Docs
into cards in the browser; Google Docs use `docs/picker.html` and the drive.file permission, which
is only asked for when someone picks a Doc.

Run `node verify-sessions.cjs` and `node auth/flashcards-test.mjs`. Release the sign-in and
storage services (`auth/` and `storage/`), then the session API, then the frontends, including the Calendar, Checklist and Messaging
repositories.

## Phone and computer settings

Phones and computers keep separate settings: which apps are off, each person's restricted apps,
whether all of CM Apps is off, Appearance, notification preferences and bill names on Today. Phone
values are stored beside the computer ones with `.phone` on the end (`restrictedPhone` in an
account), and phones use the computer value until they have one. `docs/session.js` tells the
session API and the sign-in service which kind of device it is, using the same size as Layout
manager. The browser reports this itself, so only turning something off on both truly blocks it.
Bans, invitations, administrator levels and sign-outs always cover both.

Release: the sign-in service (`auth/`), then the session API, then the frontends.

## PDF tools

`pdf-pages/` fills in, signs, merges and splits PDFs in the browser. Nothing is stored in Apps Script.
`engine.js` shows PDFs with pdf.js and writes the finished file with pdf-lib, `library.js` reads and saves
PDFs in the person's Google Drive and keeps unfinished ones in the browser for seven days, and
`signature.js` is the signature window. A PDF with all its pages is changed in place, so its form still
works afterward. A merged or shortened one is a new file, with form boxes drawn onto the page and nothing
from the removed pages left inside. `google-drive.js` is a copy of `auth/google-drive.js`.

`pdf-pages/vendor/` holds unchanged copies of pdfjs-dist 6.5.438 (legacy build), @cantoo/pdf-lib 2.11.1,
fflate 0.8.4 and two handwriting fonts, with their licenses.

Run `node verify-pdf.mjs`. Release the sign-in service (`auth/`), then the session API, then the frontends.

## Scanner

`scanner-pages/` turns photos of paper into a PDF in the browser. Nothing is stored in Apps Script.

- `paper.js` finds the paper, flattens it and cleans it up. It has no libraries, and runs in `paper-worker.js`.
  Finding looks for four straight edges around the largest, lightest area. Cleaning divides the page by the
  color of the bare paper around each spot, which takes out shadows and tints.
- `engine.js` opens photos and makes finished pages. A page is a photo, four corners, a turn and a look, so
  nothing is lost when one of them changes. `pdf-file.js` writes the PDF.
- `camera.js` is the live camera, and `scanner.js` is the page.
- `keep.js` keeps unsaved scans in the browser for seven days. `scan-drive.js` saves in the person's Google
  Drive, marked with the app property `cmApp=scan`. PDF tools lists them too, because both apps share Drive access.

`google-drive.js` is a copy of `auth/google-drive.js`. Browsers keep `paper-worker.js` and `paper.js`, so change
the `?v=` tags in `engine.js`, `paper-worker.js` and `index.html` with them.

Run `node verify-scanner.mjs`. Release the sign-in service (`auth/`), then the session API, then the frontends.

## Compare

`compare-pages/` shows what changed between two versions of a document. Nothing is stored in Apps Script, and
documents never leave the browser.

- `read.js` turns Word files, PDFs and plain text into paragraphs. Google Docs are downloaded as Word files. PDFs
  only say where each line sits, so their paragraphs are worked out from the spacing.
- `diff.js` compares two lists of paragraphs. It lines up the paragraphs, pairs the ones that are alike, joins split
  ones, spots moved ones, and then compares the words. It uses no page or library.
- `word.js` writes a Word file with tracked changes. Accepting them all gives the newer version's words, and rejecting
  them all gives the older version's.
- `compare-drive.js` reads documents from Google Drive, and `compare.js` is the page.

Curly and straight quotes always count as the same. Comments, and what's inside pictures, aren't compared.
`google-drive.js` is a copy of `auth/google-drive.js`. `vendor/` has pdf.js, copied from `pdf-pages/vendor`, and fflate
0.8.4 built with only `zipSync`, `unzipSync`, `strToU8` and `strFromU8`.

Run `node verify-compare.mjs`. Release the sign-in service (`auth/`), then the session API, then the frontends. The
file picker (`docs/picker.js`) goes out with the login site.

## File converter

`convert-pages/` changes files to another type in the browser. Nothing is stored in Apps Script or sent
anywhere, and it doesn't use Google Drive. `kinds.js` lists what each file is and what it can become.

- `pictures.js` draws a picture again as another type. `heic-worker.js` opens iPhone photos.
- `sounds.js` changes sounds and takes the sound out of videos.
- `pdfs.js` makes pictures of PDF pages, or takes the words out.
- `tables.js` and `tables-worker.js` read and write spreadsheets.
- `documents.js` opens Word files, Markdown, text and web pages. `word-file.js` writes Word files.
- `print.js` makes PDFs with real text. It lays the file out in a hidden frame, with the fonts that go in
  the PDF, then copies each word, line, box and picture to where it stood. The frame can't run scripts or
  load anything from the internet.

`convert-pages/vendor/` holds unchanged copies of the libraries and fonts, with their licenses:
mediabunny and its MP3, AAC and FLAC encoders 1.66.8, libheif-js 1.23.7, pdfjs-dist 6.5.438, @cantoo/pdf-lib
2.11.1, @cantoo/fontkit 2.0.12, docx-preview 0.4.1, jszip 3.10.2, mammoth 1.13.1, marked 18.4.4, fflate 0.8.4,
SheetJS 0.18.5, and the Liberation, Carlito and Caladea fonts. SheetJS 0.18.5 has known problems with harmful
files, and newer versions aren't on npm, so it only ever runs in `tables-worker.js`, away from the page.

Run `node verify-convert.mjs`, which needs ffmpeg, LibreOffice and Poppler. Add part of a test's name to run
only that one. Release the sign-in service (`auth/`), then the session API, then the frontends.

## Photo editor

`photo-pages/` crops, adjusts, writes on and cuts out photos in the browser. Nothing is stored in Apps
Script. An edit is a list of numbers (`picture.js`), and the preview and the finished picture are drawn
from it by the same code, so the photo itself never changes. `cutout.js` and `cutout-worker.js` find the
subject with a neural network on the device. `keep.js` keeps edited photos in the browser for seven days,
saved ones too, so their text and background can still be changed. Photos are marked with the app
property `cmApp=photo` in the person's Google Drive.

Insert photo in Document, Presentation and Sites adds a copy of a saved photo, using `photo-insert.js`.
`sites-pages/` has its own copies of `photo-insert.js`, `photo-insert.css`, `photo-drive.js` and
`google-drive.js`, because Sites has no build. Copy them again after a change.

`photo-pages/vendor/` holds unchanged copies of onnxruntime-web 1.31.1 (MIT) and the Caveat font (OFL).
`cutout-0.bin` and `cutout-1.bin` are one gzip file cut in two, because Cloudflare Pages takes at most
25 MB per file. Inside is IS-Net general use (Apache 2.0, from the DIS project, `isnet-general-use.onnx`
in the rembg releases) with weights rounded to 6 bits and input set to 640 × 640. When it changes, also
change `CACHE` and `TOTAL` in `cutout-worker.js`, because browsers keep the old one.

Run `node verify-photo.mjs`, and again with `--insert` after building Document and Presentation. Release
the sign-in service (`auth/`), then the session API, then the frontends.

## Video

`video-pages/` is a video editor and recorder that works entirely in the browser. Nothing is stored in Apps
Script. A project is a list of clips (videos and photos), captions, overlays and sounds:

- `timeline.js` works out where everything falls. A caption belongs to a moment of a clip, so it moves with it.
  Overlays and sounds have a time of their own, and `follow` moves them when the clips change.
- `compose.js` draws one moment. The page and the finished video both use it, so they always match. Colors and
  green screen use WebGL, because Safari can't filter a canvas.
- `player.js` plays the project with hidden video elements, and `sound.js` mixes the sound of the finished video.
- `engine.js` opens files and writes the finished video with Mediabunny. It reads the result back, and tries
  another encoder when one fails. Videos too long for memory go to the browser's own disk space for a day.
  Browsers that can't make MP4 make WebM.
- `video.js` is the page, `strip.js` the timeline, `panels.js` the panel beside the picture, and `stage.js` moves
  things on the picture. They share `app` in `ui.js`.
- `recorder.js` records the screen, camera and voice. `library.js` reads and saves in the person's Google Drive,
  keeps unfinished work in the browser for seven days, and packs project files (`.cmvideo`: a JSON description
  followed by the files it names).

Audio studio opens `/?from=audio` and passes a sound with `postMessage` (`cm-audio-ready`, `cm-audio`, then
`cm-audio-done` or `cm-audio-error`). `google-drive.js` is a copy of `auth/google-drive.js`.

`video-pages/vendor/` holds unchanged copies of mediabunny and @mediabunny/aac-encoder 1.66.8 (MPL 2.0),
with their licenses. The second one includes FFmpeg's AAC encoder (LGPL 2.1), for browsers without their own.

Run `node verify-video.mjs`, which needs ffmpeg. Add part of a test's name to run only that one. `SHOTS=folder`
saves pictures, and `SEED=number` changes the random edits. Changes in `video-pages/` alone need only the
frontends. Otherwise release the sign-in service (`auth/`), then the session API, then the frontends.

## Audio studio

`audio-pages/` records, trims and mixes sound, all in the browser. Nothing is stored in Apps Script.
`mix.js` works out where sounds sit and mixes them. Playing (`player.js`) and saving (`engine.js`) both
use it, so what is heard is what is saved. `clean.js` takes background noise out in a worker,
`recorder.js` and `microphone.js` record, and `library.js` reads and saves sounds in the person's Google
Drive and keeps mixes in the browser for thirty days. A `.cmaudio` project file holds the tracks and the
sounds as they were opened. `google-drive.js` is a copy of `auth/google-drive.js`.

Use in Video and Use in Podcast (`hand-over.js`) open that app with `?from=audio` and pass the sound from tab
to tab with `postMessage`: a WAV for Video, a 128 kbps MP3 for Podcast. The app sends `cm-audio-ready` until it
gets `cm-audio`, then answers `cm-audio-done` or `cm-audio-error`. Change all three apps together.

`audio-pages/vendor/` holds unchanged copies of mediabunny and @mediabunny/mp3-encoder 1.66.8 (MPL 2.0),
with their licenses. The second one includes the LAME MP3 encoder (LGPL).

Run `node verify-audio.mjs`, which needs ffmpeg. Add part of a test's name to run only that one. Release
the sign-in service (`auth/`), then the session API, then the frontends.

## Podcast

People make podcasts at podcast.charlesmaus.com (`podcast-pages/`). The episodes are stored by a separate Worker,
which shows the public pages and feeds at `listen.charlesmaus.com`. See `podcast/README.md` for its safety rules,
limits and release order.

## Beat maker

`beats-pages/` makes loops and songs. `beat.js` says what a beat is, checks files that are opened, and
turns a beat into sound. Playing (`player.js`) and saving (`make.js`) both use its `Engine`, so what is
heard is what is saved. `sounds.js` makes every drum and instrument from math, so there are no recordings
to license. `starters.js` holds the ready-made beats. Nothing is stored in Apps Script.

`keep.js` saves each beat as a `.cmbeat` file (JSON, app property `cmApp=beat`) in the person's Google
Drive, and keeps changes in the browser until Drive has them. If a beat also changed on another device,
both copies are kept. `google-drive.js` is a copy of `auth/google-drive.js`, and `vendor/` is the same as
in `audio-pages/`.

Use in Audio studio (`to-audio.js`) opens audio.charlesmaus.com with `?from=beats` and passes one or more
WAV files from tab to tab with `postMessage` (`cm-beats-ready`, `cm-beats`, then `cm-beats-done` or
`cm-beats-error`). Change both apps together.

Run `node verify-beats.mjs`, which needs ffmpeg. Add part of a test's name to run only that one. Release
the sign-in service (`auth/`), then the session API, then the frontends.

## Diagrams

`diagrams-pages/` draws flowcharts and mind maps. Each diagram is one SVG picture in the person's own
Google Drive, with the editable diagram inside it (`model.js`), marked with the app property
`cmApp=diagram` so Diagrams, Document and Presentation can list it (`library.js`). Changes wait in
this browser until Drive has them. If a diagram also changed on another device in the meantime, both
copies are kept. Nothing is stored in Apps Script. `google-drive.js` is a copy of `auth/google-drive.js`.

Insert diagram in Document and Presentation adds a picture, using `insert.js`. Changing the diagram
later doesn't change pictures already inserted.

Run `node verify-diagrams.mjs`, and again with `--insert` after building Document and Presentation.
Release the sign-in service (`auth/`), then the session API, then the frontends.

## Countdowns

`apps-script/Countdowns.js` keeps each account's countdowns in one Script Property of up to 7 KB. It stores
dates only for what people add. Holidays are stored by id, and due dates by the id of their Checklist task or
School assignment, so a changed due date moves its countdown. `countdown-dates.js` works out the days left and
the holiday dates, and is the same file in `docs/` (for the card on Today) and `countdowns-pages/`. To add a
holiday, add it there and to `COUNTDOWN_HOLIDAYS`.

Run `node verify-sessions.cjs`, and `node auth/countdowns-test.mjs` after installing `document-pages`. Release the
sign-in service (`auth/`), then the session API, then the frontends.

## Memory jar

`memories-pages/` is memories.charlesmaus.com. `apps-script/Memories.js` keeps one record per person and year in the
shared storage service, and each photo in a record of its own. A photo is shrunk in the browser to at most 100 KB.
A moment can be changed on its own day, and a missed one can be added the day after, in Denver time. After that the
backend answers only with how many moments a jar holds, until December 31 of its year. Then they unfold one at a time,
and `memories-open` remembers which ones have been. Nobody else gets a person's moments, and Search leaves them out.
Today asks for the day's moment with `memories-today` and saves it with `memories-save` (`docs/memories.js`).

Run `node verify-sessions.cjs`, and `node auth/memories-test.mjs` after installing `document-pages`.
Release: the session API, the sign-in service (`auth/`), then the frontends.

## Phones

On phones, `docs/appearance.js` and `docs/appearance.css` turn the menu into a bar with Quick
Add and a Menu button. The app links, Appearance and Sign out open below it. The same files
set tap sizes for every app, and each app's own stylesheet ends with its phone layout. Keep
the phone size in those stylesheets the same as `phone` in `docs/appearance.js`. Document
has its own phone menu in `document-pages/phone.jsx`, which borrows the same links.

## Offline mode

Document, Presentation and Spreadsheet open and save without internet, and send waiting files to
Google Drive afterwards. See `offline/README.md`. Other apps still need internet.

## Confetti

`cmConfetti` in `docs/appearance.js` rains confetti over any app when something good happens. Requests
that count, such as `complete`, are listed in `moments` there. For anything else, call
`window.cmConfetti?.rain()`, or `celebrate()` in Games. The Confetti box beside Appearance turns it off,
and the session API keeps that choice (`theme-save`), separately for phones and computers. It never
shows on a device set to reduce motion. Release the session API first, then the frontends.

## Recipes & Meals

`recipes-pages/` is recipes.charlesmaus.com. `apps-script/Recipes.js` keeps each person's recipes
and their shopping list. Planned meals are the `meal` records in `apps-script/Everyday.js`,
so Home & Errands shows the same meals and shopping list. A planned meal keeps its own copy of the
ingredients, so changing or deleting a recipe doesn't change meals already planned.

Recipes (up to 300 each person) and shopping lists are in the shared storage service, and planned
meals are in Script Properties, so the meal plan still opens while the service is unavailable.

Release: the storage service, the session API, then the sign-in service (`auth/`), then the frontends.

## School

`school-pages/` holds classes, dated work, reading schedules and grades, all private to each person.
`apps-script/School.js` keeps each class and its work in one record in the shared storage service, up to
60 KB a class and 300 KB a person. Today, Calendar, Search and Focus read a copy cached for five minutes,
which saving in School clears. Move from Checklist takes a task out of Checklist once School has saved it,
so nothing is kept twice. `school-logic.js` reads pasted schedules and works out grades.

`calculator.js` is School's calculator: solving, graphs, unit conversion and formulas. `school-math.js` reads
what is typed with its own parser, never as code, and holds the units and the common formulas. Each person's
own formulas (up to 100) are one record in the shared storage service. Recent answers and graphs stay in the browser.

Release: the storage service and the sign-in service (`auth/`), then the session API, then the frontends, including the Calendar
repository.

## Citations

`citations-pages/` keeps each person's sources in one file, `CM Citations.json`, in their own Google
Drive, so nothing is stored in Apps Script. `library.js` reads and merges that file, `cite.js` writes
the APA, MLA and Chicago styles, and `lookup.js` fills in details from Crossref (DOIs),
Open Library (ISBNs) and Wikipedia's citation service (web links). Document's Citations button (`document-pages/citations.jsx`) imports
`cite.js` and `library.js`, so a change to them also changes Document.

Run `node citations-pages/test-cite.mjs`, `node citations-pages/test.mjs`, and `node test-citations.mjs`
in `document-pages` after its build. Release the sign-in service (`auth/`) and the session API first,
then the frontends.

## Car care

`cars-pages/` is cars.charlesmaus.com. `apps-script/Cars.js` keeps each car with its reminders in one
record, and its gas and service log in one record per month, all in the shared storage service. Each
person can use 200 KB, which is roughly 1,500 log entries. A cost added to Money is an ordinary
`spending` record in `apps-script/Everyday.js` with the same id as the log entry, so Car care
can change or delete it later. Today asks for `cars-due` and lists what is due with the bills and errands.

Release: the session API, the sign-in service (`auth/`), then the frontends.

## Home Inventory

`inventory-pages/` is inventory.charlesmaus.com. `apps-script/Inventory.js` keeps one record per item, one for the
rooms with their shelves and slots, and one with the last 200 changes, all in the shared storage service. A person can
use 500 KB. An item has a count for each slot it is in, and `loose` for the ones in no slot. Items from before there
were slots were in Script Properties; they move over by themselves the first time their owner opens the app.
Counts change only through `inventory-stock` and `inventory-audit`, whose `op` id makes a repeated request count once.

The `kept` record has the categories that can't be checked out, chosen under Checkout rules. `inventoryKept_` checks it for
new loans, both in Checkout and at an inventory station. Only the owner can change it, or take an item out of such a category.

Barcodes come from a handheld scanner (fast typing that ends with Enter), the camera or typing, and all of them end
up in `scanned` in `inventory.js`. `zxing.js` and `zxing_reader.wasm` read the camera's picture and are unchanged files
from the npm package zxing-wasm 3.1.9 (MIT license). `labels.js` prints Code 128 labels on sheets of 30.

Run `node verify-sessions.cjs`, and `node auth/inventory-test.mjs` after installing `document-pages`.
Release: the session API, then the frontend right after it, because the old page can't save with the new API.

## Photo booth

People with the Photo booth invitation make booths for parties at booth.charlesmaus.com. `booth-pages/main.js`
opens one of four pages: the booth maker (`booth.js`), the booth on an iPad (`?booth=`, `kiosk.js`), a guest's
strip (`?strip=`, `phone.js`) and the party wall (`?wall=`, `wall.js`). The last three need no account. Each
link holds the booth's id and its own key, so a strip's link never opens the booth or another strip.

Booths and strips live in their own Worker, `booth/` (cm-booth-api at booth-api.charlesmaus.com). Each booth is
one Durable Object. A person has 250 MB and 50 booths, a booth has 500 strips, and all of Photo booth stops at
750 MB, because Cloudflare's free plan has 5 GB for every CM Apps service together. Strips stay until the owner
deletes them. Apps Script only confirms who is signed in, and whether a booth's owner may still use Photo booth
(`apps-script/Booth.js`). Turning the app off, or taking it away from the owner, stops their links within a
minute. Deleting an account erases its booths within a day.

The booth keeps finished strips in the browser until they are sent, so it works without internet once it is
open. Themes, layouts and filters are in `strip.js`, stickers in `props.js` and dares in `dares.js`. New theme,
layout, filter or dare set names also go in `booth/model.js`, and new themes in App manager's list in
`appearance.js`. A change to `booth/` needs the Worker published first.

Release: the Worker (`npx wrangler deploy --config booth/wrangler.jsonc`), the sign-in service (`auth/`), the
session API and the sign-in page (`Code.js` changed), then the frontends, with a new `?v=` tag for `appearance.js`
in every app. A new site also needs a Git-connected Pages project, cm-booth, with the output folder `booth-pages`,
no build command, and the domain. Test with `npm ci` and `npm test` in `booth/`.

## Shared album

People with the Shared album invitation make albums at albums.charlesmaus.com, and everyone at the event adds
photos to them. `albums-pages/main.js` opens one of three pages: the album maker (`albums.js`), the guests' album
(`?album=`, `guest.js`) and the big screen (`?screen=`, `screen.js`). The last two need no account and share one
key, which the owner can replace. Each browser makes its own key for an album, so guests can remove what they added.

Albums live in their own Worker, `albums/` (cm-albums-api at albums-api.charlesmaus.com). Each album is one Durable
Object. **All albums together stop at 1 GB.** That is `TOTAL_BYTES` in `albums/model.js`, the one number to raise,
and one person gets 40% of it. Cloudflare's free plan has 5 GB for every CM Apps service together. An album holds
600 photos, up to 100 from each guest. `shrink.js` makes photos smaller on the phone (1920 pixels, about 400 KB)
and leaves out location and camera details. Previews are fetched 24 at a time, and open pages keep a connection for
new photos, because the free plan also limits requests per day.

When the owner looks at photos first, waiting photos are only listed for the owner and the guest who added them.
Apps Script only confirms who is signed in, and whether an album's owner may still use Shared album
(`apps-script/Albums.js`). Turning the app off, or taking it away from the owner, stops their links within a
minute. Deleting an account erases its albums within a day. Photos stay until the owner deletes them.

A new look goes in `themes.js`, in `albums/model.js` and in App manager's list in `appearance.js`.

Release: the Worker (`npx wrangler deploy --config albums/wrangler.jsonc`), the sign-in service (`auth/`), the
session API and the sign-in page (`Code.js` changed), then the frontends, with a new `?v=` tag for `appearance.js`
in every app. A new site also needs a Git-connected Pages project, cm-albums, with the output folder `albums-pages`,
no build command, and the domain. Test with `npm ci` and `npm test` in `albums/`.

## Checkout

`checkout-pages/` is checkout.charlesmaus.com, for things people lend out. It has nothing to do with payments.
`apps-script/Checkout.js` keeps each thing with its loans in one record in the shared storage service. A person
can have 300 things and 200 KB, and the last 30 returned loans of each thing are kept. Names from Home Inventory
are suggested, and lending one of those things links it (`linked`, with the same id as the item): each loan remembers
its slot (`from`), and lending, returning, editing and deleting loans change the item's counts in the same save.
People, with their user numbers and PINs for the inventory station, are in one more record. Someone with `limited` can
only check things out and in there; `apps-script/Station.js` refuses Inventory Control from them. With `view` as well, they
only see what they have, and only someone with Inventory Control can check things out or in for them. PINs are saved only as an
HMAC with the session secret, so they can be replaced but not shown, and a new session secret would end all of them. Today asks for `checkout-due` and lists what
is late or due back within 4 days with the bills and errands.

Run `node verify-sessions.cjs`, and `node auth/checkout-test.mjs` after installing `document-pages`.
Release: the session API, the sign-in service (`auth/`), then the frontends.

## Color palettes

`palettes-pages/` makes palettes of 2 to 10 colors from a photo, from one color or by hand. Photos never leave
the browser. `apps-script/Palettes.js` keeps each palette as one record in the shared storage service, up to 200
per person.

- `colors.js` has all the color math: finding the main colors of a photo, matching colors, and making colors
  light or dark enough for text. `sites-pages/colors.js` is a copy, and Presentation imports it when it is built.
- Sites and Presentation ask for `palettes-list` with their own session. The person needs access to Color palettes too.
- A page in Sites keeps its own copy of the palette, and so does a Presentation deck. Changing or deleting a
  palette doesn't change them. Presentation turns a palette into the four colors of a theme with `slideColors`.

Run `node verify-sessions.cjs`, `node palettes-pages/test-colors.mjs`, `node sites/test.mjs`, and
`node auth/palettes-test.mjs` after building Presentation.
Release: the session API, the sign-in service (`auth/`), the Sites Worker (`sites/`), then the frontends. The
Sites Worker must be first, because an older one drops the palette of a page when it is saved.

## Resume builder

`resume-pages/` is resume.charlesmaus.com. `apps-script/Resume.js` keeps a person's details in one record in the
shared storage service, and each resume (up to 30) in another that says how to show them. Every change saves by itself.
`designs.js` lays a resume out as pages of text and shapes, and the preview, the printout and the PDF (`pdf.js`) are
all drawn from those pages. Text is measured and placed without kerning, so the browser and the PDF agree. To add a
design, add it to `designs` and `compose` there and to `RESUME_CHOICES` in `Resume.js`.

`resume-pages/vendor/` holds unchanged copies of @cantoo/pdf-lib 2.11.1, @pdf-lib/fontkit 1.1.1, Open Sans and
PT Serif, with their licenses. The fonts cover Latin, Greek (Open Sans only) and Cyrillic letters; for others, the app
suggests printing instead.

Run `node verify-sessions.cjs`, and `node auth/resume-test.mjs` after installing `document-pages`.
Release: the session API, the sign-in service (`auth/`), then the frontends.

## Meeting notes

`meetings-pages/` is meetings.charlesmaus.com. `apps-script/Meetings.js` keeps each meeting, with its agenda,
decisions and to-dos, in one record in the shared storage service: under its creator, or under the Group Space it's
shared with, whose members can all change it and get the app. A person or a space can use 300 KB. Each topic,
decision and to-do is saved by itself, and `meetingMerge_` keeps both versions when two people type in the same
notes, so there are no conflict messages. A follow-up copies the topics that weren't covered. Open to-dos stay in
their own meeting, and the follow-up shows them because both have the same `series`. Today asks for `meetings-due`
and lists the person's own to-dos due within 4 days with the bills and errands.

Run `node verify-sessions.cjs`, and `node auth/meetings-test.mjs` after installing `document-pages`.
Release: the session API, the sign-in service (`auth/`), then the frontends.

## Shop

People with the Shop invitation make order pages at shop.charlesmaus.com, such as for a bake sale. Anyone with a
shop's link can order without an account. There are no online payments: buyers pay in person, and the owner marks each order
paid and picked up. Shops, photos and orders live in their own Worker, `shop/` (cm-shop-api at
shop-api.charlesmaus.com). Each shop is one Durable Object, so two people can't buy the same last item. An order keeps
the names and prices of the moment it was placed. Canceling an order puts its items back on sale. Apps Script only
confirms who is signed in, and whether a shop's owner may still use Shop (`apps-script/Shop.js`). Turning Shop off, or
taking it away from the owner, closes their shops to the public within a minute. Deleting an account erases its shops
within a day. Limits: 50 shops per person, and 100 items and 3,000 orders per shop.

Release: the Worker (`npx wrangler deploy --config shop/wrangler.jsonc`), the session API,
the sign-in service (`auth/`), then the frontends. Test with `npm ci` and `npm test` in `shop/`.

## Letters to file

`letters-pages/` is letters.charlesmaus.com, for important emails and papers kept by topic, with reminders.
`apps-script/Letters.js` keeps each letter in one record in the shared storage service, and the words of a filed
email in a second one, so the list stays small. A person can have 500 letters, 400 KB of details and 2 million
characters of email. An email over about 48,000 characters is cut, and the letter says so.
PDFs, photos and attachments go to a "Letters to file" folder in the person's Google Drive, marked with the app
property `cmApp=letters`. Deleting a letter leaves its files there.

"File this email" in Email may only ask for topics and save new letters. `email-pages/` has its own copies of
`letters-drive.js` and `google-drive.js`; copy them again after a change. Today asks for `letters-due` and lists
reminders up to 4 days ahead. Another app can hand over a file it saved in Drive by opening
`https://letters.charlesmaus.com/?file=` with the file's Drive ID.

Run `node verify-sessions.cjs`, and `node auth/letters-test.mjs` after installing `document-pages`.
Release: the sign-in service (`auth/`), the session API and the sign-in page, then the frontends.

## Phase 2 release

Publish the existing Apps Script API and visitor deployments, then the login,
calendar, checklist, and Schedule sites. Keep the Apps Script deployment IDs and
Pages custom domains. Group Spaces and Search open from the login dashboard.

The space owner can invite a Google account, assign tasks, remove members, and
create or revoke a guest link for one shared poll. Members can claim tasks,
change due dates and completion, post to the space, and vote on shared polls.
A confirmed shared poll appears in the space calendar. In Today, each account
can configure its in-app notices for invitations, assignments, and open polls.
Guests can vote from the invitation link without an account or access to the space.

Run `node verify-sessions.cjs`. In separate browser profiles, join a space,
claim a task, search for it, and vote on a shared poll. Use the guest link in a
private window, then revoke the guest link and remove the member. Check that
the member loses access to the space, task, and search result and the guest
link loses access to the poll.

## Phase 1 release

Release the existing visitor sign-in and session API deployments with clasp
before publishing the frontend folders. Keep their deployment IDs and execution
settings. The session API version needs its existing `isChecklistApi_()` marker
and status-only GET handler. Publish `docs/`, `checklist-pages/`,
`calendar-pages/` and `messaging-pages/` to their current GitHub Pages sites,
and push `schedule-pages/` to `quinmaus/cm-dashboard` on `main`.

Run `node verify-sessions.cjs` before release. On a phone, save a dated task
with Quick Add, open it from Calendar and complete it in Checklist. Return to
Today and confirm the task is complete. In Messages, create a task from an
inbox message and follow the link back to that message. Create a poll from the
message, share it in Messages, and vote in a separate browser profile. Confirm
the slot as the organizer and follow the event link to Calendar. The poll link
shows the confirmed time to participants, and the calendar record is private to
the organizer. Polls created before this release have no recorded organizer
and still support guest voting.

The GitHub Pages login lives in `docs/`. Continue with Google opens the
existing Apps Script web app, which runs as the visitor and requests access to
their email address. After Google sign-in, Continue returns to the original
CharlesMaus site. Both sites use a short-lived handoff bound to the browser that
started sign-in, followed by a session scoped to that app.

Sign-in now goes through the shared service in `auth/`. The Apps Script web app
sign-in described here still works in the backend, so an older frontend can be
restored without changing it. See `auth/README.md`.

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

## CM Schedule

Push `schedule-pages/` to `main` in `quinmaus/cm-dashboard` to publish Schedule automatically.

The backend uses the two existing Apps Script deployments. Include
`Schedule.js` and the updated `Sessions.js` in both versions. Use the checked-in
`Code.js` for visitor sign-in. Preserve the session API's status-only GET,
`isChecklistApi_()` marker, anonymous access and deployer execution.

Run `node verify-sessions.cjs`. After the site is published, create a poll
while signed in, open its link in a private window, and save availability
as a guest. Reload that window, edit the response and verify the group totals.
Anyone with a poll link can answer without an account, and poll pages show no
sidebar, even when signed in. Creating and confirming polls needs Schedule access.

## Personal calendar

The login dashboard shows the signed-in account's events for the current
Monday-to-Sunday week. The standalone calendar has month and week views,
a daily or period agenda, and an editor for timed and all-day events with
a location and notes. Both sites use Mountain time (America/Denver). Events
are private to the signed-in Google account and are stored in the Apps Script
project's script properties. This calendar has its own events.

1. Run `node verify-sessions.cjs` locally. Release the backend before publishing
   either frontend. Include `Calendar.js` and the updated `Sessions.js` in both
   Apps Script versions. Use the checked-in visitor manifest and `Code.js` for
   the sign-in version. For the session API, preserve the existing deployer
   execution, anonymous access, status-only GET handler, and
   `isChecklistApi_()` marker. Use clasp to redeploy both existing deployment
   IDs so the shared configuration URLs continue working.
2. Publish the contents of `calendar-pages/` at the root of `main` in a
   GitHub Pages repository such as `quinmaus/cal`. Set the Pages custom
   domain to `cal.charlesmaus.com`. In Cloudflare, add a DNS-only CNAME
   named `cal` pointing to `quinmaus.github.io` and enable Enforce HTTPS
   in GitHub Pages when the certificate is ready.
3. Publish the updated `docs/` to the existing login Pages site. If the
   Apps Script URLs change later, update both `docs/config.js` and
   `calendar-pages/config.js`. Keep `calendar-pages/session.js` and
   `calendar-pages/calendar-dates.js` in sync with their copies in `docs/`.
4. Sign in to both sites with the same account, create an event for this
   week at `cal.charlesmaus.com`, and reload the login dashboard to see the
   event. Verify that a second Google account cannot see it. Edit and delete
   the event from the calendar and verify both changes on the dashboard.
