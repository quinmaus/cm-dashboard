// The start page, the editor and finishing a beat.
import * as connection from "./google-drive.js";
import * as keep from "./keep.js";
import { createPlayer } from "./player.js";
import { Cancelled, make as makeSound, openSample, works } from "./make.js";
import { handOver, openStudio } from "./to-audio.js";
import { start as startBeat, starters } from "./starters.js";
import { DRUMS, INSTRUMENTS } from "./sounds.js";
import { RATE, BAR, MOST, TEMPO, KEYS, SCALES, heights, midi, noteName, rescale, kindOf, stepsOf, hitsOf, patternLength, songLength, newRow, newPattern, freeName, heardRows, packSample, read } from "./beat.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title"), grid = byId("grid"), panel = byId("panel");
// `work` is the open beat with everything around it, and `beat` the beat itself.
let account = "", work = null, beat = null, busy = false, making = null;
const uid = () => crypto.randomUUID();
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
function icon(look) {
  const node = make("span", { className: "icon" });
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="' + look + '"/></svg>';
  return node;
}
const PLAY = "M7 4l13 8-13 8z", STOP = "M6 6h12v12H6z";
const announce = text => { byId("announce").textContent = text; };

function say(text, bad) {
  const spot = work ? editorStatus : homeStatus;
  spot.replaceChildren(...[text].flat());
  spot.hidden = !text;
  spot.toggleAttribute("data-bad", Boolean(bad));
}
// Runs one slow thing at a time and shows what went wrong.
async function run(message, task) {
  if (busy) return;
  busy = true;
  document.documentElement.toggleAttribute("data-busy", true);
  say(message);
  try { say(await task() || ""); return true; }
  catch (error) { if (error instanceof Cancelled) say(""); else { console.warn(error); say(error?.message || String(error), true); } }
  finally { busy = false; document.documentElement.toggleAttribute("data-busy", false); }
}

// ---- Playing ----

let songMode = false;
const player = createPlayer({ moved: showPlace, stopped: paused => { showPlay(paused); if (paused) { showPlace(null); listening = null; showListening(); } } });
function showPlay(paused) {
  byId("play").replaceChildren(icon(paused ? PLAY : STOP), make("span", { textContent: paused ? "Play" : "Stop" }));
}
showPlay(true);
function play() {
  if (songMode && !beat.song.length) return say("Add a loop to the song first, or play just the loop.", true);
  player.play(beat, songMode ? { part: part ?? 0 } : { pattern: pattern().id });
}
byId("play").onclick = () => player.playing ? player.stop() : play();
function setMode(song) {
  songMode = song;
  showModes();
  if (player.playing) play();
}
byId("play-loop").onclick = () => setMode(false);
byId("play-song").onclick = () => setMode(true);
function showModes() { byId("play-loop").ariaPressed = String(!songMode); byId("play-song").ariaPressed = String(songMode); }
let lit = [];
function showPlace(place) {
  for (const node of lit) node.classList.remove("now");
  lit = [];
  if (!work) return;
  for (const chip of byId("song").children) chip.classList.toggle("playing", place?.part != null && chip.dataset.part === String(place.part));
  if (!place) return;
  if (place.pattern !== work.pattern) { if (place.part === null) return; work.pattern = place.pattern; page = 0; refresh(); }
  const wanted = Math.floor(place.step / BAR / shown());
  if (wanted !== page && !painting) { page = wanted; refreshGrid(); }
  lit = [...byId("work").querySelectorAll('[data-step="' + place.step + '"]')];
  for (const node of lit) node.classList.add("now");
}

// ---- Changes, undo and keeping ----

const snapshot = () => JSON.stringify({ ...beat, samples: undefined });
function change(task) {
  work.past.push(snapshot());
  if (work.past.length > 150) work.past.shift();
  work.future = [];
  if (!busy) say("");
  const result = task();
  touched();
  return result;
}
function step(from, to) {
  if (!work[from].length) return;
  work[to].push(snapshot());
  Object.assign(beat, JSON.parse(work[from].pop()));
  if (!beat.patterns.some(({ id }) => id === work.pattern)) work.pattern = beat.patterns[0].id;
  if (!beat.rows.some(({ id }) => id === work.row)) work.row = beat.rows[0]?.id;
  if (part !== null && !beat.song[part]) part = null;
  if (player.looping) player.looping = work.pattern;
  title.value = beat.title;
  touched();
  refresh();
}
byId("undo").onclick = () => step("past", "future");
byId("redo").onclick = () => step("future", "past");
function touched() {
  work.edits++;
  byId("undo").disabled = !work.past.length;
  byId("redo").disabled = !work.future.length;
  keepSoon();
}
// Own sounds that undo could still bring back stay while the beat is open, but aren't written into files.
const written = from => ({ ...from, samples: Object.fromEntries(Object.entries(from.samples).filter(([id]) => from.rows.some(row => row.sample === id))) });
let keeping, sending;
function keepSoon() {
  clearTimeout(keeping);
  const mine = work;
  keeping = setTimeout(() => keepHere(mine), 600);
  sendSoon();
}
function sendSoon() {
  if (!connection.connected()) return showSaved();
  clearTimeout(sending);
  const mine = work, big = Object.values(beat.samples).reduce((sum, { data }) => sum + data.length, 0) > 5e5;
  byId("saved").textContent = "Saving…";
  sending = setTimeout(() => sendWork(mine), big ? 15000 : 3500);
}
async function keepHere(mine) {
  clearTimeout(keeping);
  if (mine.edits === mine.sent) return;
  try { await keep.keep({ key: mine.key, account, stamp: Date.now(), beat: written(mine.beat), driveId: mine.driveId, known: mine.known }); mine.kept = mine.edits; }
  catch (error) { console.warn(error); if (work === mine) say("This browser couldn’t keep your changes. Use Finish, then Download beat file, so you don’t lose them.", true); }
}
// Sends the newest version to Google Drive, one at a time.
function sendWork(mine) {
  clearTimeout(sending);
  return mine.sending = (mine.sending || Promise.resolve()).then(async () => {
    if (mine.edits === mine.sent || !connection.connected()) return;
    const edits = mine.edits;
    try {
      const { driveId, known, title: name, apart } = await keep.send({ driveId: mine.driveId, known: mine.known, beat: written(mine.beat) });
      Object.assign(mine, { driveId, known, sent: edits, trouble: "" });
      if (apart) {
        mine.beat.title = name;
        if (work === mine) { title.value = name; say("This beat was also changed somewhere else, so yours was saved as “" + name + "”. Both are in Your beats."); }
      }
      if (mine.edits === edits) { clearTimeout(keeping); await keep.drop(mine.key).catch(() => {}); } else await keepHere(mine);
    } catch (error) { console.warn(error); mine.trouble = error.message; }
    if (work === mine) showSaved();
  });
}
function showSaved() {
  const spot = byId("saved");
  if (!work.edits) return spot.replaceChildren();
  if (connection.connected()) spot.textContent = work.trouble ? "Not in Google Drive yet: " + work.trouble : work.edits === work.sent ? "Saved in Google Drive" : "Saving…";
  else spot.replaceChildren("Kept in this browser. ", button("Keep in Google Drive", connectDrive, { className: "link" }));
}
async function connectDrive() {
  await run("Connecting to Google Drive…", async () => { await connection.connect(); });
  if (!connection.connected()) return;
  if (work) sendWork(work); else showHome();
}
document.addEventListener("visibilitychange", () => { if (document.hidden && work) { keepHere(work); sendWork(work); } });
addEventListener("beforeunload", event => { if (making || work && work.edits > Math.max(work.kept, work.sent)) event.preventDefault(); });

// ---- Opening and closing ----

async function show(next, more = {}) {
  const key = more.key || uid(), release = await keep.claim(key);
  if (!release) throw new Error("This beat is open in another tab. Close it there first.");
  player.stop();
  beat = next;
  work = { key, release, beat, past: [], future: [], edits: 0, sent: 0, kept: 0, pattern: beat.patterns[0].id, row: (beat.rows.find(row => kindOf(row) === "notes") || beat.rows[0])?.id, ...more };
  page = 0; part = null; songMode = false;
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  editorStatus.hidden = true;
  document.documentElement.dataset.editing = "";
  title.value = beat.title;
  document.title = beat.title + " | Beat maker";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  byId("undo").disabled = byId("redo").disabled = true;
  byId("work").scrollTop = 0;
  showSaved();
  showModes();
  refresh();
  // A beat that hasn't reached Google Drive goes there now.
  if (work.edits) keepSoon();
}
async function leave() {
  if (!work) return;
  const old = work;
  player.stop();
  making?.abort();
  await keepHere(old);
  clearTimeout(sending);
  if (connection.connected() && old.edits !== old.sent) { byId("saved").textContent = "Saving…"; await Promise.race([sendWork(old), new Promise(resolve => setTimeout(resolve, 6000))]); }
  Promise.resolve(old.sending).finally(old.release);
  work = beat = null;
  for (const id of ["grid", "panel", "song"]) byId(id).replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "Beat maker | CM Apps";
  byId("editor").hidden = true;
}
let leaving = false;
addEventListener("popstate", async () => { if (history.state !== "open" && work && !leaving) { leaving = true; try { await leave(); } finally { leaving = false; } showHome(); } });
byId("back").onclick = () => history.back();
title.oninput = () => {
  if (!title.dataset.typing) { work.past.push(snapshot()); work.future = []; title.dataset.typing = "1"; }
  beat.title = title.value.trim() || "My beat";
  document.title = beat.title + " | Beat maker";
  touched();
};
title.onblur = () => { delete title.dataset.typing; if (work) title.value = beat.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };

async function openFile(file) {
  await run("Opening “" + file.name + "”…", async () => {
    if (file.size > 12e6) throw new Error("“" + file.name + "” isn’t a Beat maker file.");
    let data;
    try { data = read(JSON.parse(await file.text())); } catch { throw new Error("“" + file.name + "” isn’t a Beat maker file, or it’s damaged."); }
    await show(data, { edits: 1 });
  });
}
byId("open-file").onclick = () => byId("chooser").click();
byId("chooser").onchange = event => { const [file] = event.target.files; event.target.value = ""; if (file) openFile(file); };
addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files") && account) event.preventDefault(); });
addEventListener("drop", event => {
  const [file] = event.dataTransfer?.files || [];
  if (!file || !account) return;
  event.preventDefault();
  if (document.querySelector("dialog[open]")) return;
  if (work) addOwn(file); else openFile(file);
});

// ---- The grid ----

const small = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
let page = 0, part = null, brush = "x", painting = false;
const pattern = () => beat.patterns.find(({ id }) => id === work.pattern);
const chosen = () => beat.rows.find(({ id }) => id === work.row);
// How many bars fit on the screen.
const shown = () => small.matches ? 1 : 2;
const range = () => { const steps = stepsOf(pattern()), first = Math.min(page * shown() * BAR, steps - 1); return [first, Math.min(steps, first + shown() * BAR)]; };
small.addEventListener("change", () => { if (work) { page = 0; refresh(); } });
const levelNames = { "-": "Softly", x: "Normally", X: "Loudly" };
function showBrushes() { byId("brushes").replaceChildren(...Object.entries(levelNames).map(([level, name]) => button(name, () => { brush = level; showBrushes(); }, { ariaPressed: String(brush === level) }))); }
showBrushes();

function refresh() {
  const now = pattern();
  byId("tempo").value = beat.tempo;
  byId("swing").value = beat.swing;
  byId("volume").value = beat.volume;
  byId("key").value = beat.key;
  byId("scale").value = beat.scale;
  byId("bars").value = now.bars;
  byId("loops").replaceChildren(...beat.patterns.map(one => button(one.name, () => choosePattern(one.id), { ariaPressed: String(one === now), ariaLabel: "Loop " + one.name })),
    button("+", () => addPattern(), { ariaLabel: "New loop", title: "New loop", disabled: beat.patterns.length >= MOST.patterns }));
  byId("copy-loop").disabled = beat.patterns.length >= MOST.patterns;
  byId("remove-loop").disabled = beat.patterns.length < 2;
  byId("add-sound").disabled = byId("add-own").disabled = beat.rows.length >= MOST.rows;
  refreshGrid();
  showSong();
}
function refreshGrid() {
  const pages = Math.ceil(pattern().bars / shown());
  page = Math.min(page, pages - 1);
  byId("pages").replaceChildren(...pages < 2 ? [] : Array.from({ length: pages }, (_, at) => button(shown() === 1 ? "Bar " + (at + 1) : "Bars " + (at * 2 + 1) + "–" + (at * 2 + 2), () => { page = at; refreshGrid(); }, { ariaPressed: String(at === page) })));
  const active = document.activeElement?.closest?.("#grid .row"), spot = active && [active.dataset.id, document.activeElement.dataset.step, document.activeElement.dataset.part];
  grid.style.setProperty("--steps", range()[1] - range()[0]);
  panel.style.setProperty("--steps", range()[1] - range()[0]);
  grid.replaceChildren(...beat.rows.map(rowNode));
  if (!beat.rows.length) grid.append(make("p", { className: "empty", textContent: "Add a sound to get going." }));
  tabStop();
  if (spot) { const row = [...grid.children].find(({ dataset }) => dataset.id === spot[0]); (spot[1] ? row?.querySelector('[data-step="' + spot[1] + '"]') : row?.querySelector('[data-part="' + spot[2] + '"]'))?.focus({ preventScroll: true }); }
  showPanel();
}
const isSilent = row => beat.rows.some(({ solo }) => solo) ? !row.solo : row.muted;
function rowNode(row) {
  const [first, last] = range(), now = pattern(), tune = kindOf(row) === "notes";
  const name = button(row.name, () => { chooseRow(row.id); if (!player.playing) player.tap(beat, row); }, { className: "name", ariaPressed: String(row.id === work.row), title: tune ? "Show the notes of " + row.name : "Hear and change " + row.name });
  name.dataset.part = "name";
  const toggle = (key, text, about) => { const node = button(text, () => { change(() => { row[key] = !row[key]; }); refreshGrid(); }, { ariaPressed: String(row[key]), ariaLabel: about + " " + row.name, title: about }); node.dataset.part = key; return node; };
  const cells = make("div", { className: tune ? "cells tune" : "cells" });
  if (tune) {
    cells.append(...overview(row, now, first, last));
    cells.onclick = () => chooseRow(row.id);
  } else {
    const hits = hitsOf(now, row);
    for (let at = first; at < last; at++) { const node = make("button", { type: "button", tabIndex: -1 }); node.dataset.step = at; if (Math.floor(at / 4) % 2) node.classList.add("even"); putHit(node, row, at, hits[at]); cells.append(node); }
    cells.onpointerdown = event => paint(event, row, cells);
    cells.onclick = event => { if (!event.detail && event.target.dataset.step) toggleHit(row, Number(event.target.dataset.step)); };
  }
  const node = make("div", { className: "row" + (row.id === work.row ? " picked" : "") + (isSilent(row) ? " silent" : "") }, make("div", { className: "head" }, name, toggle("muted", "M", "Mute"), toggle("solo", "S", "Hear only")), cells);
  node.dataset.id = row.id;
  return node;
}
const place = at => "bar " + (Math.floor(at / BAR) + 1) + ", square " + (at % BAR + 1);
function putHit(node, row, at, level) {
  const on = level !== ".";
  if (on) node.dataset.level = level; else delete node.dataset.level;
  node.ariaPressed = String(on);
  node.ariaLabel = row.name + ", " + place(at) + (on && level !== "x" ? ", " + (level === "X" ? "loud" : "soft") : "");
}
function setHit(row, at, level) {
  const now = pattern(), hits = hitsOf(now, row);
  now.hits[row.id] = hits.slice(0, at) + level + hits.slice(at + 1);
  const node = grid.querySelector('.row[data-id="' + row.id + '"] [data-step="' + at + '"]');
  if (node) putHit(node, row, at, level);
}
function toggleHit(row, at) {
  const level = hitsOf(pattern(), row)[at] === brush ? "." : brush;
  change(() => setHit(row, at, level));
  if (level !== "." && !player.playing) player.tap(beat, row, { level });
}
// Follows a pointer from pressing to letting go. A finger that moves up or down scrolls the page instead.
function follow(event, node, { begin, move, end }) {
  if (event.button || event.isPrimary === false) return;
  const touch = event.pointerType === "touch", from = event.clientX;
  let begun = false, moved = false;
  const first = () => { if (!begun) { begun = painting = true; begin(); } };
  // Keeps the space bar for playing.
  if (!touch) { event.preventDefault(); first(); }
  const moving = next => { if (next.pointerId !== event.pointerId) return; if (Math.abs(next.clientX - from) > (touch ? 8 : 3)) moved = true; if (moved || !touch) { first(); move(next, moved); } };
  const finish = next => {
    if (next.pointerId !== event.pointerId) return;
    for (const [type, act] of [["pointermove", moving], ["pointerup", finish], ["pointercancel", finish]]) removeEventListener(type, act);
    if (next.type === "pointerup") first();
    if (begun) { painting = false; end?.(moved); }
  };
  addEventListener("pointermove", moving);
  addEventListener("pointerup", finish);
  addEventListener("pointercancel", finish);
}
const stepAt = (event, box) => { const [first, last] = range(); return Math.min(last - 1, Math.max(first, first + Math.floor((event.clientX - box.left) / box.width * (last - first)))); };
function paint(event, row, cells) {
  const box = cells.getBoundingClientRect(), begin = stepAt(event, box);
  let level, before = begin;
  follow(event, cells, {
    begin() { level = hitsOf(pattern(), row)[begin] === brush ? "." : brush; change(() => setHit(row, begin, level)); if (level !== "." && !player.playing) player.tap(beat, row, { level }); },
    move(next) {
      const at = stepAt(next, box);
      // Squares that a quick move jumped over are filled in too.
      while (before !== at) { before += Math.sign(at - before); if (hitsOf(pattern(), row)[before] !== level) setHit(row, before, level); }
    }
  });
}
function overview(row, now, first, last) {
  const list = now.notes[row.id] || [], high = heights(beat.scale) - 1, steps = last - first, marks = [];
  for (let at = first; at < last; at++) { const node = make("i", { className: "beat" + (Math.floor(at / 4) % 2 ? " even" : "") }); node.dataset.step = at; marks.push(node); }
  for (const { at, degree, length } of list) if (at < last && at + length > first) {
    const node = make("b"), from = Math.max(at, first), until = Math.min(at + length, last);
    node.style.cssText = "left:" + (from - first) / steps * 100 + "%;width:calc(" + (until - from) / steps * 100 + "% - 2px);bottom:" + (12 + degree / high * 66) + "%";
    marks.push(node);
  }
  return marks;
}
function chooseRow(id) {
  work.row = id;
  for (const row of grid.children) { row.classList.toggle("picked", row.dataset.id === id); const name = row.querySelector(".name"); if (name) name.ariaPressed = String(row.dataset.id === id); }
  showPanel();
  if (kindOf(chosen()) === "notes") panel.scrollIntoView({ block: "nearest" });
}
// Arrow keys move between the squares, and Tab passes them by.
function tabStop(node = grid.querySelector("button[data-step]")) { grid.querySelector('button[data-step][tabindex="0"]')?.setAttribute("tabindex", "-1"); if (node) node.tabIndex = 0; }
grid.addEventListener("focusin", event => { if (event.target.matches("button[data-step]")) tabStop(event.target); });
grid.addEventListener("keydown", event => {
  if (!event.target.matches("button[data-step]") || event.ctrlKey || event.metaKey || event.altKey) return;
  const at = Number(event.target.dataset.step), rows = [...grid.querySelectorAll(".row:has(button[data-step])")], row = rows.indexOf(event.target.closest(".row")), [first, last] = range();
  const to = { ArrowLeft: [row, at - 1], ArrowRight: [row, at + 1], ArrowUp: [row - 1, at], ArrowDown: [row + 1, at], Home: [row, first], End: [row, last - 1] }[event.key];
  if (!to) return;
  event.preventDefault();
  if (to[1] >= 0 && to[1] < stepsOf(pattern()) && (to[1] < first || to[1] >= last)) { page += to[1] < first ? -1 : 1; refreshGrid(); }
  [...grid.querySelectorAll(".row:has(button[data-step])")][to[0]]?.querySelector('[data-step="' + to[1] + '"]')?.focus();
});

// ---- The chosen sound ----

const percent = value => Math.round(value * 100) + "%";
const sideText = value => Math.abs(value) < .03 ? "Middle" : Math.round(Math.abs(value) * 100) + "% " + (value < 0 ? "left" : "right");
// One undo step for each time a slider is moved, and the sound follows while it moves.
function slides(node, thing, key, text, output) {
  let sliding = false;
  const name = () => { node.ariaValueText = text(thing()[key]); node.title = text(thing()[key]); if (output) output.textContent = text(thing()[key]); };
  node.oninput = () => { const value = Number(node.value), set = () => { thing()[key] = value; }; if (sliding) { set(); touched(); } else change(set); sliding = true; name(); };
  node.onchange = () => { sliding = false; };
  if (work) name();
  return node;
}
function field(label, row, key, low, high, text = percent) {
  const node = make("input", { type: "range", min: low, max: high, step: .01 }), output = make("output");
  node.value = row[key];
  node.dataset.part = key;
  return make("label", { className: "field" }, label, make("span", {}, slides(node, () => row, key, text, output), output));
}
const groups = (() => { const all = new Map(); for (const [id, { name, group }] of Object.entries(DRUMS)) { if (!all.has(group)) all.set(group, []); all.get(group).push([id, name]); } all.set("Instruments", Object.entries(INSTRUMENTS).map(([id, { name }]) => [id, name])); return all; })();
const soundChoices = names => [...groups].filter(([group]) => names(group)).map(([group, list]) => { const node = make("optgroup", { label: group }); node.append(...list.map(([value, textContent]) => make("option", { value, textContent }))); return node; });
function showPanel() {
  const row = chosen(), focus = panel.contains(document.activeElement) && document.activeElement.dataset.part, at = beat.rows.indexOf(row);
  if (!row) return panel.replaceChildren();
  const tune = kindOf(row) === "notes", list = [], name = make("input", { type: "text", value: row.name, maxLength: 40, autocomplete: "off", spellcheck: false });
  name.dataset.part = "rename";
  name.onchange = () => { change(() => { row.name = name.value.trim() || row.name; }); refreshGrid(); };
  name.onkeydown = event => { if (event.key === "Enter") name.blur(); };
  list.push(make("label", { className: "field" }, "Name", name));
  if (!row.sample) {
    const sound = make("select", {}, ...soundChoices(group => (group === "Instruments") === tune));
    sound.value = row.sound;
    sound.dataset.part = "sound";
    sound.onchange = () => {
      const before = (tune ? INSTRUMENTS : DRUMS)[row.sound].name;
      change(() => { row.sound = sound.value; if (row.name === before) row.name = (tune ? INSTRUMENTS : DRUMS)[row.sound].name; });
      if (!player.playing) player.tap(beat, row, { degree: tune ? 7 : undefined });
      refreshGrid();
    };
    list.push(make("label", { className: "field" }, "Sound", sound));
  }
  list.push(field("Volume", row, "volume", 0, 1.5), field("Side", row, "pan", -1, 1, sideText), field("Room", row, "room", 0, 1), field("Echo", row, "echo", 0, 1));
  if (tune) {
    const chords = make("input", { type: "checkbox", checked: row.chords });
    chords.dataset.part = "chords";
    chords.onchange = () => change(() => { row.chords = chords.checked; });
    list.push(make("label", { className: "check" }, chords, "Play chords"));
  }
  const move = by => { change(() => { beat.rows.splice(at, 1); beat.rows.splice(at + by, 0, row); }); refreshGrid(); }, part = (node, name) => { node.dataset.part = name; return node; };
  list.push(make("span", { className: "row-tools" }, part(button("↑", () => move(-1), { ariaLabel: "Move " + row.name + " up", title: "Move up", disabled: !at }), "up"), part(button("↓", () => move(1), { ariaLabel: "Move " + row.name + " down", title: "Move down", disabled: at === beat.rows.length - 1 }), "down"),
    button("Remove", () => { change(() => { beat.rows.splice(at, 1); for (const one of beat.patterns) { delete one.hits[row.id]; delete one.notes[row.id]; } }); work.row = (beat.rows[at] || beat.rows[at - 1])?.id; refresh(); }, { ariaLabel: "Remove " + row.name })));
  // Drawing the notes again keeps them where they were scrolled to.
  panel.replaceChildren(make("div", { className: "settings" }, ...list), ...tune ? [roll(row)] : []);
  if (focus) panel.querySelector('[data-part="' + focus + '"]')?.focus({ preventScroll: true });
}

// ---- Notes ----

let lastLength = 2, cursor = null;
const covering = (list, at, degree) => list.find(one => one.degree === degree && one.at <= at && one.at + one.length > at);
function setLength(list, one, length) {
  const after = list.filter(other => other !== one && other.degree === one.degree && other.at > one.at).reduce((least, { at }) => Math.min(least, at), stepsOf(pattern()));
  one.length = Math.max(1, Math.min(length, after - one.at));
}
function roll(row) {
  const high = heights(beat.scale), octave = SCALES[beat.scale].steps.length, names = make("div", { className: "note-names" }), area = make("div", { className: "notes", tabIndex: 0 });
  area.dataset.part = "notes";
  area.setAttribute("role", "group");
  area.ariaLabel = "Notes of " + row.name + ". Arrow keys move, Enter adds or removes a note, and Shift with left or right changes its length.";
  for (let degree = high - 1; degree >= 0; degree--) names.append(button(noteName(midi(beat, row, degree)), () => player.tap(beat, row, { degree }), { tabIndex: -1, className: degree % octave ? "" : "home-note" }));
  const list = () => pattern().notes[row.id] ||= [];
  function draw() {
    const [first, last] = range(), steps = last - first, marks = [];
    for (let at = first; at < last; at++) { const node = make("i", { className: "beat" + (Math.floor(at / 4) % 2 ? " even" : "") }); node.dataset.step = at; node.style.left = (at - first) / steps * 100 + "%"; marks.push(node); }
    for (let degree = 0; degree < high; degree += octave) { const node = make("i", { className: "home-line" }); node.style.bottom = degree / high * 100 + "%"; marks.push(node); }
    const put = (node, at, degree, length) => { const from = Math.max(at, first), until = Math.min(at + length, last); node.style.cssText = "left:" + (from - first) / steps * 100 + "%;width:" + (until - from) / steps * 100 + "%;bottom:" + degree / high * 100 + "%"; marks.push(node); };
    for (const { at, degree, length, level } of pattern().notes[row.id] || []) if (at < last && at + length > first) { const node = make("b"); node.dataset.level = level; put(node, at, degree, length); }
    if (cursor && cursor.at >= first && cursor.at < last && cursor.degree < high) put(make("i", { className: "cursor" }), cursor.at, cursor.degree, 1);
    area.replaceChildren(...marks);
  }
  const changed = () => { draw(); const cells = grid.querySelector('.row[data-id="' + row.id + '"] .cells'), [first, last] = range(); cells?.replaceChildren(...overview(row, pattern(), first, last)); };
  area.style.setProperty("--notes", high);
  names.style.setProperty("--notes", high);
  const press = (at, degree) => {
    const one = covering(list(), at, degree);
    if (one) return one;
    const fresh = { at, degree, length: 1, level: brush };
    list().push(fresh);
    setLength(list(), fresh, lastLength);
    if (!player.playing) player.tap(beat, row, { degree, level: brush });
    return fresh;
  };
  const lift = one => { if (one.level === brush) { pattern().notes[row.id] = list().filter(other => other !== one); return true; } one.level = brush; };
  area.onpointerdown = event => {
    const box = area.getBoundingClientRect(), at = stepAt(event, box), degree = Math.min(high - 1, Math.max(0, Math.floor((box.bottom - event.clientY) / box.height * high)));
    let one, old, before;
    follow(event, area, {
      begin() { cursor = null; old = Boolean(covering(list(), at, degree)); change(() => { one = press(at, degree); }); before = one.length; changed(); },
      move(next, far) { if (!far) return; const length = stepAt(next, box) - one.at + 1; if (Math.max(1, length) !== one.length) { setLength(list(), one, length); touched(); changed(); } },
      end(far) { if (old && !far) { lift(one); touched(); changed(); } else if (one.length !== before || !old) lastLength = one.length; }
    });
  };
  area.onfocus = () => { if (area.matches(":focus-visible")) { const [first] = range(); cursor ||= { at: first, degree: octave }; cursor.at = Math.max(first, cursor.at); draw(); } };
  area.onblur = () => { cursor = null; if (work) draw(); };
  area.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key], [first, last] = range();
    if (!by && event.key !== "Enter") return;
    event.preventDefault();
    cursor ||= { at: first, degree: octave };
    const one = covering(list(), cursor.at, cursor.degree), said = () => noteName(midi(beat, row, cursor.degree)) + ", " + place(cursor.at);
    if (event.key === "Enter") {
      let gone = false;
      change(() => { if (one) gone = lift(one); else press(cursor.at, cursor.degree); });
      changed();
      return announce((gone ? "Removed " : "Set ") + said());
    }
    if (event.shiftKey && by[0]) {
      if (!one) return;
      change(() => setLength(list(), one, one.length + by[0]));
      lastLength = one.length;
      changed();
      return announce(one.length + (one.length === 1 ? " square long" : " squares long"));
    }
    cursor.at = Math.max(0, Math.min(stepsOf(pattern()) - 1, cursor.at + by[0]));
    cursor.degree = Math.max(0, Math.min(high - 1, cursor.degree + by[1]));
    const now = covering(list(), cursor.at, cursor.degree);
    announce(said() + (now ? ", note" : ""));
    if (cursor.at < first || cursor.at >= last) { const keptCursor = cursor; page += cursor.at < first ? -1 : 1; refreshGrid(); cursor = keptCursor; panel.querySelector(".notes").focus(); panel.querySelector(".notes").onfocus(); return; }
    draw();
  };
  draw();
  return make("div", { className: "roll" }, names, area, make("p", { className: "roll-hint", textContent: "Press a square to add a note, and drag to make it longer. Press a note to take it out." }));
}

// ---- Loops ----

function choosePattern(id) {
  work.pattern = id;
  page = 0;
  part = null;
  if (player.playing && songMode) player.stop();
  if (player.looping) player.looping = id;
  refresh();
}
function addPattern(from) {
  const fresh = from ? { ...structuredClone(from), id: uid(), name: freeName(beat) } : newPattern(uid(), freeName(beat), pattern().bars);
  change(() => beat.patterns.push(fresh));
  choosePattern(fresh.id);
}
byId("copy-loop").onclick = () => { addPattern(pattern()); say("Loop " + pattern().name + " is a copy. Change it as you like, then add it to the song."); };
byId("clear-loop").onclick = () => { change(() => { pattern().hits = {}; pattern().notes = {}; }); refresh(); };
byId("remove-loop").onclick = () => {
  const { id, name } = pattern();
  change(() => { beat.patterns = beat.patterns.filter(one => one.id !== id); beat.song = beat.song.filter(one => one.pattern !== id); });
  if (songMode) player.stop();
  choosePattern(beat.patterns[0].id);
  say("Removed loop " + name + ". Undo brings it back.");
};
byId("bars").onchange = event => {
  const bars = Number(event.target.value), now = pattern(), before = stepsOf(now), after = bars * BAR;
  change(() => {
    // A longer loop starts out repeating what was there.
    for (const row of beat.rows) {
      if (now.hits[row.id]) now.hits[row.id] = hitsOf(now, row).repeat(Math.max(1, after / before)).slice(0, after);
      if (now.notes[row.id]) now.notes[row.id] = Array.from({ length: Math.max(1, after / before) }, (_, time) => now.notes[row.id].map(one => ({ ...one, at: one.at + time * before }))).flat().filter(({ at }) => at < after).map(one => ({ ...one, length: Math.min(one.length, after - one.at) }));
    }
    now.bars = bars;
  });
  refresh();
};

// ---- Speed, key and new sounds ----

const tempo = byId("tempo");
function setTempo(value) {
  value = Math.round(value);
  if (!Number.isFinite(value)) { tempo.value = beat.tempo; return; }
  const next = Math.min(TEMPO[1], Math.max(TEMPO[0], value));
  if (next !== beat.tempo) change(() => { beat.tempo = next; });
  tempo.value = next;
  if (value !== next) say("The speed can be from " + TEMPO.join(" to ") + " beats a minute.");
  showSong();
}
tempo.onchange = () => setTempo(tempo.value.trim() ? Number(tempo.value) : NaN);
tempo.onkeydown = event => { const by = { ArrowUp: 1, ArrowDown: -1 }[event.key]; if (by) { event.preventDefault(); setTempo(beat.tempo + by); } else if (event.key === "Enter") tempo.blur(); };
byId("slower").onclick = () => setTempo(beat.tempo - 2);
byId("faster").onclick = () => setTempo(beat.tempo + 2);
let clicks = [];
byId("tap-tempo").onclick = () => {
  const now = performance.now();
  clicks = clicks.length && now - clicks.at(-1) > 2000 ? [now] : [...clicks.slice(-7), now];
  if (clicks.length > 2) setTempo(60000 * (clicks.length - 1) / (now - clicks[0])); else say("Keep clicking Tap in time with the music.");
};
slides(byId("swing"), () => beat, "swing", value => value ? percent(value * 2) : "None");
slides(byId("volume"), () => beat, "volume", percent);
byId("key").append(...KEYS.map((textContent, value) => make("option", { value, textContent })));
byId("key").onchange = event => { change(() => { beat.key = Number(event.target.value); }); refresh(); };
byId("scale").append(...Object.entries(SCALES).map(([value, { name }]) => make("option", { value, textContent: name })));
byId("scale").onchange = event => { change(() => rescale(beat, event.target.value)); refresh(); };
byId("add-sound").append(make("option", { value: "", textContent: "Add a sound…" }), ...soundChoices(() => true));
function addRow(row) {
  change(() => beat.rows.push(row));
  work.row = row.id;
  refresh();
  if (!player.playing) player.tap(beat, row, { degree: 7 });
  grid.lastElementChild.scrollIntoView({ block: "nearest" });
}
byId("add-sound").onchange = event => { const sound = event.target.value; event.target.value = ""; if (sound) addRow(newRow(uid(), sound)); };
byId("add-own").onclick = () => byId("sample-chooser").click();
byId("sample-chooser").onchange = event => { const [file] = event.target.files; event.target.value = ""; if (file) addOwn(file); };
async function addOwn(file) {
  if (beat.rows.length >= MOST.rows) return say("A beat can have up to " + MOST.rows + " sounds. Remove one first.", true);
  const used = new Set(beat.rows.map(({ sample }) => sample).filter(Boolean));
  if (used.size >= MOST.samples) return say("A beat can have up to " + MOST.samples + " sounds of your own. Remove one first.", true);
  const mine = work;
  await run("Opening “" + file.name + "”…", async () => {
    const data = await openSample(file), id = uid(), name = file.name.replace(/\.[a-z0-9]{2,7}$/i, "").slice(0, 40) || "My sound";
    if (work !== mine) return;
    beat.samples[id] = { name, data: packSample(data) };
    addRow({ id: uid(), name, sample: id, volume: .8, pan: 0, room: 0, echo: 0, muted: false, solo: false, chords: false });
    return data.length >= MOST.seconds * RATE ? "Added the first " + MOST.seconds + " seconds of “" + name + "”." : "";
  });
}

// ---- The song ----

const clock = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds) % 60).padStart(2, "0");
function showSong() {
  const picked = part !== null && beat.song[part], focus = byId("song-tools").contains(document.activeElement) && document.activeElement.ariaLabel;
  byId("song").replaceChildren(...beat.song.map((one, at) => {
    const used = beat.patterns.find(({ id }) => id === one.pattern), chip = button(used.name + (one.times > 1 ? " ×" + one.times : ""), () => {
      if (player.playing && !songMode) player.stop();
      part = part === at ? null : at; work.pattern = one.pattern; page = 0;
      if (player.playing && part !== null) play();
      refresh();
    }, { ariaPressed: String(part === at), ariaLabel: "Part " + (at + 1) + ", loop " + used.name + ", " + one.times + (one.times === 1 ? " time" : " times") });
    chip.dataset.part = at;
    chip.style.flexGrow = chip.style.minWidth = "";
    chip.style.width = Math.min(12, 2.6 + one.times * used.bars * .55) + "rem";
    return chip;
  }));
  if (!beat.song.length) byId("song").append(make("span", { className: "empty", textContent: "Line up your loops to make a song." }));
  const tool = (text, name, act, off) => button(text, () => { change(act); if (player.playing && songMode) player.stop(); showSong(); }, { ariaLabel: name, title: name, disabled: Boolean(off) });
  byId("song-tools").replaceChildren(...picked ? [
    tool("−", "Repeat it less", () => { picked.times--; }, picked.times < 2), tool("+", "Repeat it more", () => { picked.times++; }, picked.times >= MOST.times),
    tool("←", "Move it earlier", () => { beat.song.splice(part, 1); beat.song.splice(--part, 0, picked); }, !part), tool("→", "Move it later", () => { beat.song.splice(part, 1); beat.song.splice(++part, 0, picked); }, part === beat.song.length - 1),
    tool("✕", "Take it out of the song", () => { beat.song.splice(part, 1); part = null; })] : []);
  if (focus) byId("song-tools").querySelector('[aria-label="' + focus + '"]')?.focus();
  byId("add-part").textContent = "Add loop " + pattern().name;
  byId("add-part").disabled = beat.song.length >= MOST.song;
  byId("song-length").textContent = beat.song.length ? clock(songLength(beat) / RATE) : "";
}
byId("add-part").onclick = () => {
  change(() => { const last = beat.song.at(-1), id = work.pattern; if (last?.pattern === id && last.times < MOST.times) last.times++; else beat.song.push({ pattern: id, times: 1 }); });
  showSong();
  byId("song").scrollLeft = byId("song").scrollWidth;
};

// ---- Finishing ----

const safe = name => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Beat";
function send(blob, name) {
  const url = URL.createObjectURL(blob), link = make("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 600000);
}
const closeSave = () => { byId("save").open = false; };
const what = byId("what"), times = byId("times"), kind = byId("kind"), apart = byId("apart");
const wanted = () => what.value === "song" ? {} : { pattern: work.pattern, times: Number(times.value) };
byId("save").ontoggle = () => {
  if (!byId("save").open || !work) return;
  player.stop();
  what.options[0].textContent = "Loop " + pattern().name;
  what.options[1].disabled = !beat.song.length;
  what.value = songMode && beat.song.length ? "song" : "loop";
  kind.value = work.format ||= window.cmLayout.setting("format");
  showNote();
};
kind.onchange = () => { work.format = kind.value; showNote(); };
what.onchange = times.onchange = showNote;
function showNote() {
  const loop = what.value === "loop", length = (loop ? patternLength(beat, pattern()) * Number(times.value) : songLength(beat)) / RATE, heard = heardRows(beat, loop ? work.pattern : null).length;
  byId("times-row").hidden = !loop;
  byId("download").disabled = byId("to-audio").disabled = !heard;
  byId("save-note").textContent = !heard ? "There’s nothing to hear yet. Fill in some squares first." : clock(length) + " long." + (loop && kind.value === "mp3" ? " Choose WAV if you want to repeat it without a gap." : "");
}
const makingDialog = byId("making-dialog");
function progress(share, text = Math.floor(share * 100) + "%") {
  byId("making-bar").value = share;
  if (byId("making-note").textContent !== text) byId("making-note").textContent = text;
}
byId("making-cancel").onclick = () => making?.abort();
makingDialog.oncancel = event => { event.preventDefault(); making?.abort(); };
async function finish(task) {
  making = new AbortController();
  const { signal } = making;
  byId("making-heading").textContent = "Making your sound";
  progress(0, "Starting…");
  makingDialog.showModal();
  try { const result = await task(signal); window.cmConfetti?.rain(); return result; }
  catch (error) { if (signal.aborted) throw new Cancelled(); throw error; }
  finally { making = null; makingDialog.close(); }
}
const nameFor = choice => safe(beat.title + (choice.pattern && beat.patterns.length > 1 ? " " + pattern().name : ""));
byId("download").onclick = () => {
  const choice = wanted(), name = nameFor(choice) + "." + kind.value;
  closeSave();
  run("", () => finish(async signal => { send(await makeSound(beat, choice, kind.value, progress, signal), name); return "Downloaded “" + name + "”."; }));
};
byId("to-audio").onclick = () => {
  const choice = wanted(), name = nameFor(choice), rows = apart.checked ? heardRows(beat, choice.pattern) : null;
  closeSave();
  // Opened first, because browsers only allow a new tab right after a click.
  const studio = openStudio();
  if (!studio) return say("Your browser blocked the Audio studio tab. Allow popups for this site and try again.", true);
  run("", () => finish(async signal => {
    const files = [];
    if (rows) for (const [at, row] of rows.entries()) files.push({ name: row.name, file: await makeSound(beat, { ...choice, only: row.id }, "wav", share => progress((at + share) / rows.length), signal) });
    else files.push({ name, file: await makeSound(beat, choice, "wav", progress, signal) });
    byId("making-heading").textContent = "Sending it to Audio studio";
    progress(1, "Waiting for Audio studio in the other tab. If it asks you to sign in, do that there.");
    await handOver(studio, name, files, signal);
    return "Your beat is in the Audio studio tab.";
  })).finally(studio.stop);
};
byId("save-file").onclick = () => { closeSave(); const name = safe(beat.title) + ".cmbeat"; send(new Blob([JSON.stringify(written(beat))], { type: "application/json" }), name); say("Downloaded “" + name + "”."); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { closeSave(); byId("save").firstElementChild.focus(); } };

const plays = event => event.key === " " && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target.closest?.("summary, a, select, .save-menu, .site-header, input:not([type=range])") && (!event.target.closest?.("button") || event.target.closest("#grid button[data-step], #play, .note-names"));
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("input:not([type=range], [type=checkbox])");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "s") { event.preventDefault(); keepHere(work); if (connection.connected()) sendWork(work); }
    // Boxes being typed in have their own undo.
    else if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
  } else if (plays(event)) { event.preventDefault(); if (!event.repeat) byId("play").click(); }
});
// Firefox presses a button when the space bar is let go.
document.addEventListener("keyup", event => { if (work && plays(event)) event.preventDefault(); });

// ---- The start page ----

let listening = null;
function showListening() { for (const node of byId("starts").querySelectorAll(".listen")) { const on = node.dataset.id === listening; node.replaceChildren(icon(on ? STOP : PLAY)); node.ariaLabel = (on ? "Stop " : "Listen to ") + node.dataset.name; node.title = on ? "Stop" : "Listen"; } }
function drawStarts() {
  const open = id => run("", () => { const fresh = startBeat(id, uid); return show(fresh); });
  const picture = id => {
    const from = startBeat(id, uid), box = make("span", { className: "picture" });
    box.setAttribute("aria-hidden", "true");
    for (const row of from.rows.filter(row => kindOf(row) !== "notes").slice(0, 4)) for (const level of hitsOf(from.patterns[0], row).slice(0, BAR)) { const dot = make("i"); if (level !== ".") dot.className = level === "-" ? "soft" : "on"; box.append(dot); }
    return box;
  };
  byId("starts").replaceChildren(...[{ id: "blank", name: "Blank", about: "The usual sounds and an empty grid" }, ...starters].map(({ id, name, about, tempo }) => {
    const tile = make("div", { className: "start" }, make("button", { type: "button", className: "start-open", onclick: () => open(id) }, picture(id), make("strong", { textContent: name }), make("small", { textContent: about + (tempo ? ". " + tempo + " beats a minute" : "") })));
    if (tempo) {
      const listen = make("button", { type: "button", className: "listen", onclick: () => {
        const stopping = listening === id;
        player.stop();
        if (!stopping) { player.play(startBeat(id, uid), {}); listening = id; }
        showListening();
      } });
      Object.assign(listen.dataset, { id, name });
      tile.append(listen);
    }
    return tile;
  }));
  showListening();
}
const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
let driveFiles = [], round = 0;
async function showHome() {
  const mine = ++round;
  byId("home").hidden = false;
  let drafts = await keep.drafts(account).catch(() => []);
  const list = () => {
    if (work || mine !== round) return;
    const row = (name, about, open, remove) => make("li", {}, make("button", { type: "button", className: "file", onclick: open }, make("strong", { textContent: name }), make("small", { textContent: about })), deleter(name, remove));
    const here = new Set(drafts.map(({ driveId }) => driveId).filter(Boolean));
    byId("files").replaceChildren(
      ...drafts.map(draft => row(draft.beat.title, connection.connected() ? "Not in Google Drive yet" : "Kept in this browser until " + day(draft.stamp + keep.KEEP), () => openDraft(draft), async () => { await keep.drop(draft.key); if (draft.driveId) await keep.remove(draft.driveId); })),
      ...driveFiles.filter(({ id }) => !here.has(id)).map(file => row(keep.titleOf(file), "In Google Drive, " + day(file.modifiedTime), () => openDrive(file), () => keep.remove(file.id))));
    byId("saved-beats").hidden = !byId("files").children.length && connection.connected();
    byId("drive-offer").hidden = connection.connected();
  };
  list();
  try {
    if (!await connection.resume()) return list();
    driveFiles = await keep.list();
    list();
    // Beats that were closed before they reached Google Drive go there now, unless another tab has them open.
    for (const draft of drafts) {
      if (work || mine !== round) return;
      const release = await keep.claim(draft.key);
      if (!release) continue;
      try { await keep.send(draft); await keep.drop(draft.key); } finally { release(); }
    }
    if (drafts.length && mine === round) { drafts = await keep.drafts(account); driveFiles = await keep.list(); list(); }
  } catch (error) { console.warn(error); if (!work && mine === round) { list(); say(error.message, true); } }
}
// Asks again before deleting.
function deleter(name, remove) {
  const node = button("Delete", async () => {
    if (!node.dataset.sure) {
      node.dataset.sure = "1";
      node.textContent = "Delete it?";
      setTimeout(() => { delete node.dataset.sure; node.textContent = "Delete"; }, 5000);
      return;
    }
    await run("Deleting “" + name + "”…", async () => { await remove(); return "Deleted “" + name + "”." + (connection.connected() ? " It’s in Google Drive’s trash for 30 days." : ""); });
    showHome();
  }, { ariaLabel: "Delete " + name });
  return node;
}
const openDraft = draft => run("Opening “" + draft.beat.title + "”…", async () => {
  const now = await keep.find(draft.key);
  // It may have reached Google Drive while the list was on the screen.
  if (!now) { showHome(); throw new Error("That beat has just moved to Google Drive. Open it from the list."); }
  await show(read(now.beat), { key: now.key, driveId: now.driveId, known: now.known, edits: 1 });
});
const openDrive = file => run("Opening “" + keep.titleOf(file) + "”…", async () => {
  const { about, data } = await keep.open(file.id);
  await show({ ...read(data), title: keep.titleOf(about).slice(0, 100) || "My beat" }, { driveId: about.id, known: about.modifiedTime });
});
byId("connect-drive").onclick = connectDrive;

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
if (history.state === "open") history.replaceState(null, "");
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    // Someone signed out here on purpose, so leave nothing of theirs behind for the next person.
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) keep.clear().catch(() => {});
    status.append("Beat maker is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  if (!works()) { status.textContent = "This browser can’t play beats. Use a current version of Chrome, Edge, Safari or Firefox."; return; }
  cmSession.navigationAccess().then(access => { if (access && !access.appAccess.audio) byId("studio-part").hidden = true; });
  drawStarts();
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
