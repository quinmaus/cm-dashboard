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

## Drive

Google Drive → Connect Google Drive requests drive.file. Use Save as new
Google Doc to convert the current DOCX into a Google Doc. Browsing files
created outside the app is optional and requests full Drive permission.
Google may require verification or a test-user listing for that scope.

Google Drive → Browse existing Google Docs → choose a document. The editor
works on a DOCX export. Drive limits exports to 10 MB. Saving as a new copy
is recommended for files with comments, suggestions, document tabs or
complex formatting. Update original requires confirmation and checks the
Drive version immediately before replacing the contents. This is not an
atomic lock. Avoid simultaneous editing. A browser draft does not automatically
sync to Drive.

The existing Google OAuth web client in docs/config.js must allow the
JavaScript origin https://login.charlesmaus.com and have the Drive API
enabled in its Google Cloud project. The login popup only passes a short-lived
token to the production editor origin. The editor keeps it in memory.
No Google credentials belong in this directory.

## Deployment and tests

Push to main in quinmaus/cm-dashboard. The cm-document Cloudflare Pages
project builds this directory with npm run build and publishes dist.
The cm-document-router Worker serves that output on document.charlesmaus.com.
Only router changes require redeploying deployment/wrangler-document.jsonc.
GitHub Pages publishes docs/document-drive.html and docs/document-drive.js.

Run npm ci, npm run build, then node test.mjs with Chrome installed. The test
serves the built files inside a temporary browser context, mocks Google, and
uses disposable local drafts. Pass the production URL as the first argument
to check the live build. Run node test-connection.mjs to check the live
sign-in prompt without granting access. To verify real Drive writes, use a
disposable document, then check both creation and replacement in Google Docs.

Open-source licenses are bundled at /licenses.txt.
