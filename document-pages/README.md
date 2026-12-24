# CM Document

[Open the editor](https://document.charlesmaus.com/). Start typing, click the
title to rename the document, or use Open to import a Word file or recover a
draft. Ctrl+S saves locally. Word downloads a .docx. File → Export provides
Markdown and an image-based PDF of the current page layout. For selectable
text or complex layouts, keep the Word original.

The editor requires a CM Apps invitation. Drafts are stored in IndexedDB by account in the current browser
profile. Deleting a local draft never deletes the Drive file. Disconnect
removes the active token from the editor. It does not remove local files or
revoke Google's grant.

## Checklists

Checklist (Ctrl+Shift+9) turns the selected lines into checkbox items, or back
into normal text. Its arrow chooses whether checking an item crosses out the
text. The choice is stored per item in the checkbox's tag. checklist.jsx writes
real Word checkboxes, so they stay clickable in Word, but only this editor
adds or removes the cross-out.

## Live sharing

Share creates a live copy of the current Word file and opens it in this
same editor at a private link (see live/README.md). Typing merges as people
edit together; formatting and layout changes sync as whole-document updates.
collab.js holds the sync. Save local copy brings it back to Open → Documents.

## Drive

Google Drive → Connect Google Drive asks for the limited drive.file
permission. The connection lasts for the browser tab, including reloads,
until Google's token expires (about an hour). When it expires, the toolbar
shows Reconnect Drive; edits keep saving on the device meanwhile.

- Save to Google Drive creates a Google Doc from the current document and
  links the draft to it. Linked drafts sync automatically a few seconds
  after you stop typing (and on Ctrl+S).
- Open from Google Drive shows Google's file picker. Choosing a Doc grants
  access to that file only, so full Drive permission isn't needed. You can
  turn syncing on or off for each opened Doc.
- Each sync replaces the Google Doc with the version in CM Document, even
  if it was edited in Google Docs since the last sync (no prompt).
  Reopening a linked draft pulls newer content from Google Docs when there
  are no local changes.
- Syncing replaces the Doc's content with a Word conversion, so Google Docs
  comments, suggestions and tabs can be lost.
- Network errors, rate limits and Google outages are retried automatically.

The popup page is docs/document-drive.html on login.charlesmaus.com. The
OAuth web client in docs/config.js must allow that JavaScript origin and
have the Drive and Google Picker APIs enabled. If the picker asks for an
API key, set window.CM_GOOGLE_API_KEY in docs/config.js to a browser key
restricted to login.charlesmaus.com and the Picker API. No other Google
credentials belong in this directory.

## Phones and the home screen

phone.jsx turns on the phone layout for small screens and fits the text to the
screen width. public/assets holds the app manifest, icons and sw.js, which keeps
only the program files on the device, never documents or account data. They sit
in assets because the router Worker only serves that folder; _headers lets sw.js
cover the whole site.

## Deployment and tests

Push to main in quinmaus/cm-dashboard. The cm-document Cloudflare Pages
project builds this directory with npm run build and publishes dist.
The cm-document-router Worker serves that output on document.charlesmaus.com.
Only router changes require redeploying deployment/wrangler-document.jsonc.
GitHub Pages publishes docs/document-drive.html and docs/document-drive.js.

Run npm ci, npm run build, then node test.mjs, node test-checklist.mjs and node test-phone.mjs
with Chrome installed. The test
serves the built files inside a temporary browser context, mocks Google, and
uses disposable local drafts. Pass the production URL as the first argument
to check the live build. Run node test-connection.mjs to check the live
sign-in prompt without granting access. To verify real Drive writes, use a
disposable document, then check both creation and replacement in Google Docs.

Open-source licenses are bundled at /licenses.txt.
