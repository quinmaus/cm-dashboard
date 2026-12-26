# CM Spreadsheet

Open https://spreadsheet.charlesmaus.com using a CM Apps invitation. The shared sidebar follows the same access and temporary restriction rules as Document.

Rename a workbook by editing its title. Committed edits save to this browser's IndexedDB under your CM Apps account. Ctrl+S saves manually. Open lists local drafts and imports .xlsx or .csv files. Deleting a draft leaves Drive files untouched. Keep an external copy before clearing browser data or changing devices. Editing the same draft in multiple tabs can overwrite changes.

Excel downloads the workbook. Export also offers CSV, PDF or Markdown for the current sheet. PDF uses a table layout and standard fonts. Charts opens a panel beside the grid. Select a table, or one cell to use the whole sheet, and choose Add from selection. The chart appears on the sheet beside its data: drag it to move it, drag a corner to resize it, click it and press Delete to remove it, and use Edit or the panel to change it. Charts can be column, bar, line, area, pie, doughnut or scatter, with a title, axis titles and legend position. They update as cells change, follow their cells when rows or columns are inserted or removed, and save with the draft and in live shared copies. Numbers typed as text, such as $1,200 or 45%, are read as numbers. Repeated labels are added up or averaged, dates can be grouped by day, week, month or year, and line and area charts of dates use a time scale. Tables without numbers, such as a list of emails, chart how often each value appears. Excel downloads and Google Drive uploads include each chart as a picture on a Charts tab. Inserting pictures into cells is turned off because Excel and Drive copies can't carry them yet.

Google Drive uses drive.file access from the CM Apps sign-in (see ../auth/README.md). Choose from Google Drive opens an existing Sheet and gives access to that file only. Google tokens stay in memory. Save as new Google Sheet uploads an XLSX conversion. Update original checks edit permission and Drive version before replacement. This check is not an atomic lock. Drive exports are limited to 10 MB. Advanced formatting, filters, comments, charts, validation, external references and unsupported formulas may be lost during conversion. Save a new copy when in doubt. Live collaboration, macros and pivot tables are outside this release.

## Deployment

From spreadsheet-pages run npm ci, npm run build and node test.mjs with Chrome installed. The browser test uses mocked accounts and Drive responses. Push to main to publish through Cloudflare Pages (cm-spreadsheet). Only router changes require pnpm dlx wrangler@4.173.1 deploy --config ../deployment/wrangler-spreadsheet.jsonc. Publish docs/picker.* alongside this app. Licenses are bundled at /licenses.txt.

## Offline

The app opens and saves drafts without internet. See ../offline/README.md.
