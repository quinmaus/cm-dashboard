// Spreadsheets to Excel, CSV or PDF.
import { pagePdf } from "./documents.js";
import { Stopped } from "./sounds.js";

export const EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const escape = text => text.replace(/[&<>"]/g, sign => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);

function work(message, signal) {
  const worker = new Worker(new URL("./tables-worker.js", import.meta.url));
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Stopped()), { once: true });
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error === "locked" ? "This spreadsheet has a password, so it can’t be converted here." : "This spreadsheet couldn’t be opened. It may be damaged.")) : resolve(data);
    worker.onerror = () => reject(new Error("The part that reads spreadsheets couldn’t load. Check your internet connection, then try again."));
    worker.postMessage(message, [message.bytes]);
  }).finally(() => worker.terminate());
}
export async function convert(file, plain, { to, paper }, name, progress, signal) {
  const found = await work({ bytes: await file.arrayBuffer(), plain, to }, signal);
  if (to === "xlsx") return { files: [{ name, blob: new Blob([found.made], { type: EXCEL }) }] };
  const { sheets } = found;
  if (!sheets.length) throw new Error("This spreadsheet is empty.");
  const clean = text => text.replace(/[\\/:*?"<>|]/g, "-");
  // The mark at the start tells Excel how accents are written.
  if (to === "csv") return { files: sheets.map(sheet => ({ name: sheets.length > 1 ? name + " - " + clean(sheet.name) : name, blob: new Blob(["\ufeff" + sheet.text], { type: "text/csv;charset=utf-8" }) })) };
  const cells = sheets.reduce((sum, { rows }) => sum + rows.reduce((count, row) => count + row.length, 0), 0);
  if (cells > 60000) throw new Error("This spreadsheet is too big for a PDF. Choose Excel or CSV.");
  const wide = Math.max(...sheets.map(({ rows }) => rows.reduce((most, row) => Math.max(most, row.length), 0)));
  const html = sheets.map(({ name: title, rows, merges }, at) => {
    const hidden = new Set(), spans = new Map(), count = rows.reduce((most, row) => Math.max(most, row.length), 0);
    for (const { r, c, rows: down, cols } of merges) { spans.set(r + "," + c, [down, cols]); for (let y = 0; y < down; y++) for (let x = 0; x < cols; x++) if (y || x) hidden.add(r + y + "," + (c + x)); }
    const line = (row, r) => "<tr>" + Array.from({ length: count }, (_, c) => { if (hidden.has(r + "," + c)) return ""; const cell = row[c], span = spans.get(r + "," + c); return "<td" + (cell?.number ? ' class="n"' : "") + (span ? ' rowspan="' + Math.min(span[0], rows.length - r) + '" colspan="' + Math.min(span[1], count - c) + '"' : "") + ">" + escape(cell?.text || "") + "</td>"; }).join("") + "</tr>";
    // The top row repeats on every page when it looks like headings.
    const heading = rows.length > 1 && rows[0].length > 1 && rows[0].every(cell => cell?.text && !cell.number) && !merges.some(merge => merge.r === 0 && merge.rows > 1);
    return (sheets.length > 1 ? "<h2" + (at ? ' class="next"' : "") + ">" + escape(title) + "</h2>" : "") + "<table>" + (heading ? "<thead>" + line(rows[0], 0) + "</thead>" : "") + "<tbody>" + rows.slice(heading ? 1 : 0).map((row, r) => line(row, r + (heading ? 1 : 0))).join("") + "</tbody></table>";
  }).join("");
  const style = "<style>body{font:10pt/1.35 Calibri,sans-serif;color:#111}h2{font-size:14pt;margin:0 0 8pt}.next{break-before:page}table{border-collapse:collapse;margin-bottom:12pt}td{padding:2pt 5pt;border:1px solid #c4c9c4;max-width:22em;overflow-wrap:break-word;vertical-align:top;white-space:pre-wrap}td.n{text-align:right;white-space:nowrap}thead td{font-weight:700;background:#eef1ee}</style>";
  const { blob, traced } = await pagePdf(html, style, { title: name, paper, sideways: wide > 6 }, progress);
  return { files: [{ name, blob }], note: traced ? "Some letters or emoji went in as small pictures, so they can’t be selected." : "" };
}
