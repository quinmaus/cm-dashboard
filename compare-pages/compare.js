// The start page with its two versions, and the page that shows what changed.
import * as connection from "./google-drive.js";
import * as drive from "./compare-drive.js";
import { compare } from "./diff.js";
import { level, readFile, readText } from "./read.js";
import { writeWord } from "./word.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), chooser = byId("chooser"), rows = byId("rows"), scroll = byId("scroll");
const NAMES = ["Older version", "Newer version"], KINDS = { word: "Word file", pdf: "PDF", text: "Text file", google: "Google Doc", pasted: "Pasted text" };
const KEPT = "cm-compare.work", wide = new Intl.NumberFormat("en-US");
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
const plural = (count, word) => wide.format(count) + " " + word + (count === 1 ? "" : "s");

// Each version is { name, kind, paragraphs, notes }, or { text } while it is being pasted.
let account = "", versions = [{ text: "" }, { text: "" }], wanted = 0, busy = false, result = null, stops = [], place = -1, files = [];
const options = { hide: false, capitals: false, punctuation: false, spaces: true, formatting: true };
let view = "side";

function say(text, bad) { homeStatus.textContent = text || ""; homeStatus.toggleAttribute("data-bad", Boolean(bad)); }
async function run(message, task) {
  if (busy) return;
  busy = true;
  document.documentElement.toggleAttribute("data-busy", true);
  say(message);
  // Lets the message show before the page is kept busy.
  await new Promise(resolve => setTimeout(resolve, 30));
  try { say(await task() || ""); }
  catch (error) { console.warn(error); say(error?.message || String(error), true); }
  finally { busy = false; document.documentElement.toggleAttribute("data-busy", false); }
}

// ---- Choosing versions ----

const filled = one => Boolean(one.paragraphs || one.text.trim());
const settled = one => one.paragraphs ? one : { name: "", kind: "text", from: "pasted", notes: [], paragraphs: readText(one.text) };
const countWords = paragraphs => paragraphs.reduce((sum, one) => sum + (one.runs.map(run => run.t).join("").match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length || 0), 0);

function showVersions(focus) {
  byId("versions").replaceChildren(...versions.flatMap((one, side) => {
    const box = make("div", { className: "version" }), title = make("h3", { textContent: NAMES[side], id: "version-" + side });
    box.dataset.side = side;
    if (one.paragraphs) {
      const change = button("Change", () => { versions[side] = { text: "" }; changed(side); }, { ariaLabel: "Change the " + NAMES[side].toLowerCase() });
      box.append(title, make("div", { className: "chosen" }, make("strong", { textContent: one.name }), make("small", { textContent: KINDS[one.from] + ", " + plural(one.words, "word") }), change));
    } else {
      const count = make("small", { textContent: one.text.trim() ? plural(countWords(readText(one.text)), "word") : "" });
      const text = make("textarea", { value: one.text, placeholder: "Paste text here", spellcheck: false, oninput: () => { one.text = text.value; count.textContent = text.value.trim() ? plural(countWords(readText(text.value)), "word") : ""; ready(); keep(); } });
      text.setAttribute("aria-labelledby", "version-" + side);
      box.append(title, text, make("div", { className: "sources" },
        button("Choose a file", () => { wanted = side; chooser.value = ""; chooser.click(); }), button("Google Drive", () => { wanted = side; openDrive(); }), count));
    }
    return side ? [button("⇄", swapHome, { className: "swap", title: "Swap the two versions", ariaLabel: "Swap the two versions" }), box] : [box];
  }));
  ready();
  if (focus !== undefined) byId("versions").querySelector('[data-side="' + focus + '"] :is(textarea, button)')?.focus();
}
function ready() {
  byId("compare").disabled = !versions.every(filled);
  byId("clear").hidden = !versions.some(filled);
}
function changed(focus) { say(""); showVersions(focus); keep(); }
function swapHome() { versions.reverse(); changed(); }
byId("clear").onclick = () => { versions = [{ text: "" }, { text: "" }]; changed(0); };

async function take(list, side) {
  // Two files together fill both sides, with the one changed first as the older version.
  const chosen = [...list].slice(0, 2);
  if (!chosen.length) return;
  if (chosen.length > 1) { chosen.sort((a, b) => a.lastModified - b.lastModified); side = 0; }
  await run("Opening " + (chosen.length > 1 ? "both files" : "“" + chosen[0].name + "”") + "…", async () => {
    for (const [at, file] of chosen.entries()) await put(file, side + at);
    if (list.length > 2) return "Only the first two files were opened.";
  });
}
async function put(file, side, from) {
  const read = await readFile(file);
  versions[side] = { ...read, from: from || read.kind, words: countWords(read.paragraphs) };
  showVersions();
  keep();
}
chooser.onchange = () => take(chooser.files, wanted);

// Files can be dropped on a version, or anywhere on the page.
const holdsFiles = event => event.dataTransfer?.types.includes("Files");
addEventListener("dragover", event => { if (!holdsFiles(event)) return; event.preventDefault(); if (!byId("home").hidden) document.documentElement.toggleAttribute("data-dropping", true); });
addEventListener("dragleave", event => { if (!event.relatedTarget) document.documentElement.removeAttribute("data-dropping"); });
addEventListener("drop", event => {
  if (!holdsFiles(event)) return;
  event.preventDefault();
  document.documentElement.removeAttribute("data-dropping");
  if (byId("home").hidden || busy) return;
  const spot = event.target.closest?.(".version")?.dataset.side;
  take(event.dataTransfer.files, spot !== undefined ? Number(spot) : filled(versions[0]) && !filled(versions[1]) ? 1 : 0);
});

// ---- Google Drive ----

const dialog = byId("drive"), driveStatus = byId("drive-status");
async function openDrive() {
  if (busy) return;
  const ask = (message, bad) => { driveStatus.textContent = message; driveStatus.toggleAttribute("data-bad", Boolean(bad)); };
  byId("drive-search").value = "";
  files = [];
  listDrive();
  dialog.showModal();
  ask("Opening Google Drive…");
  try {
    if (!await connection.resume()) await connection.connect();
    files = await drive.list();
    listDrive();
    ask(files.length ? "" : "No documents here yet. Documents you make in CM Apps show up here, and you can find any other file below.");
  } catch (error) { console.warn(error); ask(error.message, true); }
}
function listDrive() {
  const look = byId("drive-search").value.trim().toLowerCase(), day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  byId("drive-search").hidden = files.length < 8;
  const kind = type => type.includes("google-apps") ? "Google Doc" : type === "application/pdf" ? "PDF" : type === "text/plain" ? "Text file" : "Word file";
  byId("drive-files").replaceChildren(...files.filter(file => file.name.toLowerCase().includes(look)).map(file => make("li", {},
    make("button", { type: "button", className: "file", onclick: () => fromDrive(file.id, file.name) }, make("strong", { textContent: file.name }), make("small", { textContent: kind(file.mimeType) + ", changed " + day(file.modifiedTime) })))));
}
function fromDrive(id, name) {
  dialog.close();
  run("Opening " + (name ? "“" + name + "”" : "your document") + "…", async () => {
    const { file, google } = await drive.read(id);
    await put(file, wanted, google && "google");
  });
}
byId("drive-search").oninput = listDrive;
byId("drive-close").onclick = () => dialog.close();
byId("drive-pick").onclick = async () => {
  try { const id = await connection.pick("compare"); if (id) fromDrive(id); }
  catch (error) { driveStatus.textContent = error.message; driveStatus.toggleAttribute("data-bad", true); }
};

// ---- What changed ----

const single = () => cmLayout.phone.matches || view === "one";
function work() {
  const [a, b] = versions.map(settled), sides = [level(a, b), level(b, a)], both = a.kind === "word" && b.kind === "word";
  const { hide, ...ignore } = options;
  // Paragraphs in a PDF are worked out from where its lines sit, so splits and joins there aren't real changes.
  result = { ...compare(...sides, { ...ignore, formatting: both && ignore.formatting, breaks: a.kind === "pdf" || b.kind === "pdf" }), sides, versions: [a, b], open: new Set() };
  byId("formatting-option").hidden = !both;
  draw();
}

function start() {
  run("Comparing…", async () => {
    work();
    byId("home").hidden = true;
    byId("result").hidden = false;
    document.documentElement.toggleAttribute("data-result", true);
    if (history.state !== "result") history.pushState("result", "");
    scroll.scrollTop = 0;
    scroll.focus({ preventScroll: true });
    keep();
  });
}
byId("compare").onclick = start;
function leave() {
  result = null;
  rows.replaceChildren();
  byId("result").hidden = true;
  byId("home").hidden = false;
  document.documentElement.removeAttribute("data-result");
  document.title = "Compare | CM Apps";
  showVersions();
  keep();
}
byId("back").onclick = () => history.back();
addEventListener("popstate", () => { if (history.state !== "result" && result) leave(); else if (history.state === "result" && !result && versions.every(filled)) start(); });

const title = (one, side) => one.name || NAMES[side];
function draw() {
  const { total, versions: [a, b] } = result, changes = total.change + total.add + total.del + total.move + total.format;
  document.title = "Compare " + title(a, 0) + " and " + title(b, 1) + " | CM Apps";
  document.documentElement.dataset.view = single() ? "one" : "side";
  for (const one of byId("views").children) one.setAttribute("aria-pressed", String(one.dataset.view === view));
  for (const box of document.querySelectorAll("[data-option]")) box.checked = options[box.dataset.option];
  const parts = [[total.change, "changed"], [total.add, "added"], [total.del, "removed"], [total.move, "moved"], [total.format, "with new formatting"]].filter(([count]) => count).map(([count, name], at) => (at ? wide.format(count) : plural(count, "paragraph")) + " " + name);
  const words = [[total.wordsAdded, "added"], [total.wordsRemoved, "removed"]].filter(([count]) => count).map(([count, name], at) => (at ? wide.format(count) : plural(count, "word")) + " " + name);
  const ignoring = [["capitals", "capital letters"], ["punctuation", "punctuation"]].filter(([id]) => options[id]).map(([, name]) => name);
  byId("total").replaceChildren(changes ? make("strong", { textContent: parts.join(", ") + "." }) : make("strong", { textContent: "Nothing changed. Both versions say the same thing." }), changes && words.length ? " " + words.join(", ") + "." : "");
  byId("notes").textContent = [...result.versions.flatMap((one, side) => one.notes.map(note => "“" + title(one, side) + "” " + note + ".")),
    ignoring.length ? "Ignoring " + ignoring.join(" and ") + "." : "", result.versions.some(one => one.kind === "pdf") ? "Pictures and formatting aren’t compared in PDFs." : ""].filter(Boolean).join(" ");
  byId("names").replaceChildren(...[a, b].map((one, side) => make("div", { className: side ? "new" : "old" }, make("small", { textContent: NAMES[side] }), one.name ? make("strong", { textContent: one.name }) : "")));
  drawRows();
  place = -1;
  showPlace();
}

function drawRows() {
  const list = result.rows, one = single(), out = [];
  const plain = row => row.type === "same";
  for (let at = 0; at < list.length; at++) {
    if (options.hide && plain(list[at]) && !result.open.has(at)) {
      // Keep one paragraph on each side of a change, so it's clear where the change is.
      let end = at;
      while (list[end + 1] && plain(list[end + 1]) && !result.open.has(end + 1)) end++;
      const from = at ? at + 1 : at, to = end === list.length - 1 ? end : end - 1, count = to - from + 1;
      if (count > 1) {
        if (from > at) out.push(drawRow(list[at], one));
        out.push(button("Show " + plural(count, "paragraph") + " that stayed the same", () => {
          for (let spot = from; spot <= to; spot++) result.open.add(spot);
          drawRows();
          rows.children[out.findIndex(node => node.dataset.from === String(from))]?.scrollIntoView({ block: "nearest" });
          showPlace();
        }, { className: "hidden-rows" }));
        out.at(-1).dataset.from = from;
        at = to;
        continue;
      }
      for (; at <= end; at++) out.push(drawRow(list[at], one));
      at--;
      continue;
    }
    out.push(drawRow(list[at], one));
  }
  rows.replaceChildren(...out);
  stops = list.filter(row => row.type !== "same" && row.type !== "moveOut");
}

const TAGS = { add: "Added", del: "Removed", format: "Formatting changed" };
function drawRow(row, one) {
  const node = make("div", { className: "row" }), tag = [];
  node.dataset.type = row.type;
  row.node = node;
  if (row.partner) {
    const down = result.rows.indexOf(row.partner) > result.rows.indexOf(row);
    tag.push(button((row.type === "moveOut" ? "Moved " + (down ? "down" : "up") : "Moved from " + (down ? "below" : "above")) + (down ? " ↓" : " ↑"), () => goTo(row.partner), { className: "tag" }));
  } else if (TAGS[row.type]) tag.push(make("span", { className: "tag", textContent: TAGS[row.type] }));
  if (one) node.append(make("div", { className: "cell" }, ...tag, ...words(row, "both")));
  else {
    const mine = row.a.length ? "a" : "b";
    node.append(make("div", { className: "cell" }, ...mine === "a" && row.type !== "format" ? tag : [], ...words(row, "a")), make("div", { className: "cell" }, ...mine === "b" || row.type === "format" ? tag : [], ...words(row, "b")));
  }
  return node;
}

// The paragraphs of a row, as one version has them or with both together.
function words(row, side) {
  const own = side === "a" ? row.a.map(at => result.sides[0][at]) : side === "b" ? row.b.map(at => result.sides[1][at]) : row.b.length ? row.b.map(at => result.sides[1][at]) : row.a.map(at => result.sides[0][at]);
  if (!own.length) return [];
  const out = [];
  let at = 0, paragraph, mark = null, last = "";
  const begin = () => {
    const { kind, level: depth, label, place: where } = own[Math.min(at, own.length - 1)];
    paragraph = make("p", { className: "text " + (kind === "row" ? "cells" : kind) });
    if (depth) paragraph.style.setProperty("--depth", depth);
    if (where) paragraph.append(make("span", { className: "where", textContent: where }), " ");
    if (label) paragraph.append(make("span", { className: "label", textContent: label }), " ");
    out.push(paragraph);
    mark = null;
  };
  const add = (op, ...nodes) => {
    if (op === "same") { mark = null; paragraph.append(...nodes); return; }
    const name = op === "del" ? "DEL" : "INS";
    if (mark?.tagName !== name) paragraph.append(mark = document.createElement(name));
    mark.append(...nodes);
  };
  begin();
  for (const step of row.ops) {
    const token = side === "a" ? row.left[step.a] : row.right[step.b] || (side === "both" && step.op === "del" ? row.left[step.a] : null);
    if (!token) continue;
    const op = step.op === "del" || step.op === "add" ? step.op : "same";
    if (token.break) {
      if (op !== "same") add(op, "¶");
      if (side !== "both" || op !== "del") { at++; begin(); }
      last = "";
      continue;
    }
    let space = token.s;
    // Together, a removed word and the one that took its place can meet with no space between them.
    if (side === "both" && !space && last && last !== op) space = op === "same" ? row.left[step.a]?.s || "" : op === "add" && last === "del" && token.word ? " " : "";
    if (space) { if (mark && op !== "same" && last === op) mark.append(space); else { mark = null; paragraph.append(space); } }
    const nodes = token.pic ? [picture(token)] : (token.parts || []).map(part => part.f ? make("span", { className: [...part.f].map(one => "f-" + one).join(" "), textContent: part.t }) : part.t);
    add(op, ...step.look ? [make("span", { className: "look", title: "Formatting changed" }, ...nodes)] : nodes);
    last = op;
  }
  if (row.look && side !== "a") out[0].classList.add("look");
  return out;
}
function picture(token) {
  const chip = make("span", { className: "picture", textContent: "Picture" });
  if (token.url) chip.prepend(make("img", { src: token.url, alt: "", loading: "lazy", onerror: event => event.target.remove() }));
  return chip;
}

function showPlace() {
  byId("place").textContent = !stops.length ? "No changes" : place < 0 ? plural(stops.length, "change") : wide.format(place + 1) + " of " + wide.format(stops.length);
  byId("earlier").disabled = byId("later").disabled = !stops.length;
}
function goTo(row) {
  rows.querySelector("[data-current]")?.removeAttribute("data-current");
  row.node.toggleAttribute("data-current", true);
  row.node.scrollIntoView({ block: row.node.offsetHeight > scroll.clientHeight * .7 ? "start" : "center" });
  const spot = stops.indexOf(row.type === "moveOut" ? row.partner : row);
  if (spot >= 0) place = spot;
  showPlace();
}
function step(by) {
  if (!stops.length) return;
  goTo(stops[place < 0 ? by > 0 ? 0 : stops.length - 1 : (place + by + stops.length) % stops.length]);
}
byId("earlier").onclick = () => step(-1);
byId("later").onclick = () => step(1);
byId("views").onclick = event => { const chosen = event.target.dataset.view; if (chosen && chosen !== view) { view = chosen; again(false); } };
cmLayout.phone.addEventListener("change", () => { if (result) again(false); });
// Shows the result again, staying at the same change where there is one.
function again(anew) {
  const row = !anew && stops[place];
  if (anew) work(); else draw();
  if (row) goTo(row);
  keep();
}
for (const box of document.querySelectorAll("[data-option]")) box.onchange = () => { options[box.dataset.option] = box.checked; again(box.dataset.option !== "hide"); };
byId("swap").onclick = () => { versions.reverse(); shutMenus(); again(true); };

function shutMenus(but) { for (const menu of document.querySelectorAll(".menu[open]")) if (menu !== but) menu.open = false; }
document.addEventListener("pointerdown", event => shutMenus(event.target.closest?.(".menu")));
for (const menu of document.querySelectorAll(".menu")) menu.onkeydown = event => { if (event.key === "Escape") { event.stopPropagation(); menu.open = false; menu.firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!result || event.ctrlKey || event.metaKey || event.altKey || event.target.matches?.("input, textarea, select") || document.querySelector("dialog[open]")) return;
  const by = { n: 1, p: -1 }[event.key.toLowerCase()];
  if (by) { event.preventDefault(); step(by); }
});

byId("word").onclick = () => {
  shutMenus();
  const [a, b] = result.versions, name = (b.name || a.name || "Comparison").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 100) + " changes.docx";
  const link = make("a", { href: URL.createObjectURL(writeWord(result, ...result.sides, "Changes from " + title(a, 0) + " to " + title(b, 1))), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};
byId("print").onclick = () => { shutMenus(); print(); };

// ---- Remembering, until the tab closes ----

function keep() {
  try {
    const bare = versions.map(one => one.paragraphs ? { ...one, paragraphs: one.paragraphs.map(paragraph => ({ ...paragraph, runs: paragraph.runs.map(({ url, ...run }) => run) })) } : one);
    if (versions.some(filled)) sessionStorage.setItem(KEPT, JSON.stringify({ account, versions: bare, options, view, open: Boolean(result) }));
    else sessionStorage.removeItem(KEPT);
  } catch { sessionStorage.removeItem(KEPT); /* Too long to remember. It only matters if the page is refreshed. */ }
}
function restore() {
  let kept;
  try { kept = JSON.parse(sessionStorage.getItem(KEPT)); } catch { return; }
  if (kept?.account !== account || kept.versions?.length !== 2) return;
  versions = kept.versions;
  Object.assign(options, kept.options);
  view = kept.view;
  return kept.open;
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { sessionStorage.removeItem(KEPT); cmSession.clear(); location.reload(); }
};
cmLayout.follow("view", value => { view = value; }, { opening: true });
cmLayout.follow("unchanged", value => { options.hide = value === "hide"; }, { opening: true });
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    // Someone signed out here on purpose, so leave nothing of theirs behind for the next person.
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) sessionStorage.removeItem(KEPT);
    status.append("Compare is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  const open = restore();
  byId("home").hidden = false;
  showVersions();
  if (open && versions.every(filled)) start();
  else if (history.state === "result") history.replaceState(null, "");
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
