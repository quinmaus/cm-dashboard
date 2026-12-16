# CM Presentation

Open https://presentation.charlesmaus.com with an invited CM Apps account. Double-click text to edit it. Drag objects to move them and drag the bottom right handle to resize. Choose New slide for six layouts. Drag thumbnails to reorder slides. Ctrl+M adds a body slide, Ctrl+D duplicates the selection or slide, and Ctrl+S saves locally. Use Present for a full-screen slideshow with arrow key navigation.

Drafts autosave in IndexedDB for the current account on this browser. Clearing site data removes local drafts. Open imports .pptx files. Export creates an editable widescreen PowerPoint, an image-based PDF, a PNG of the active slide, or a Markdown outline with notes. PowerPoint import covers basic slide text, shapes, images and notes. Complex layouts, mixed text styles, masters, charts, tables, transitions, animations and embedded media may change or be omitted. Keep the original file.

Google Drive requests drive.file for app files. Browsing existing presentations optionally requests full Drive access. Google Slides conversions use PowerPoint. Drive export limits apply. Update original checks the Drive version before writing, without locking the file against simultaneous changes. Prefer Save as new for files that contain advanced features.

Share creates a separate live copy. Add editors by CM Apps email and send them the copied link. Each person also needs app access. Live files lists recent links on this device. Edits sync to the shared Cloudflare service. Save local copy creates a draft for Google Drive or independent editing. Image-heavy decks can exceed the collaboration service limits. See ../live/README.md.

## Build and verify

Run npm ci, npm run build and node test.mjs --drive in this directory. For the collaboration test, start the local fixture described in ../live/README.md and add --live. Tests use disposable Chrome profiles, simulated identities and mocked Google Drive responses. Push to main to publish through Cloudflare Pages (cm-presentation). Only router changes require pnpm dlx wrangler@4.173.1 deploy --config ../deployment/wrangler-presentation.jsonc. Deploy the CM session, SSO, shared navigation and live service changes alongside the editor. Open source license notices are at /licenses.txt.
