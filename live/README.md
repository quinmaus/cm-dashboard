# CM Apps live editing

Share creates an independent CM Apps copy and opens a private URL. Add editors by their CM Apps email and give them the link. No invitation email is sent. Everyone must also have active access to the corresponding app. The owner can revoke editors or delete the shared copy. Removing access cannot recall copies already saved. Live files lists recent links in this browser for this account.

Content lives in a Cloudflare Durable Object identified by app and room UUID. The Worker validates the app session with the CM Apps account endpoint on connect and during refresh. Only the owner can edit the allowlist. The room stores owner and editor email addresses and Yjs state. The regular browser drafts and Google Drive files are separate. Use Save local copy to work with the normal export and Drive tools.

Document shares rich text, basic styles and headings. Complex Word layout, images, tables and comments are outside the live editor. Spreadsheet shares individual cells. A single cell has one winning value when changed concurrently. Coordinate structural changes such as sorting and inserting rows. Keep original files for recovery. Limits include 20 editor addresses, 1.5 MB per sync message and 1.8 MB for the encoded state including change history.

Run npm ci in live and both editor folders. Build each editor with npm run build. Use the local-only test fixture with node live/fixture.mjs, then run pnpm dlx wrangler@4.173.1 dev --local --ip 127.0.0.1 --port 8793 --config live/.wrangler/wrangler.json. Run node live/test.mjs from the repository root in a second terminal. The fixture substitutes test identities and has no public routes. Deploy only live/wrangler.jsonc for production. Rebuild both editors when shared client code changes.
