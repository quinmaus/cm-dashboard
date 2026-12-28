// The start page, the editor, recording and saving.
import * as connection from "./google-drive.js";
import * as library from "./library.js";
import * as engine from "./engine.js";
import * as recorder from "./recorder.js";
import { player as createPlayer } from "./player.js";
import { handOver, openApp } from "./hand-over.js";
import { RATE, CELL, LEAST, plan, total, lengthOf, endOf, clipsOn, soundOf, free, trimmed, split, closeGap, cutSilences, evenVolume, exact, clock, readClock } from "./mix.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title");
const strip = byId("strip"), timeline = byId("timeline"), marks = byId("marks"), rows = byId("rows");
let account = "", driveFiles = [], work = null, busy = false;
const uid = () => crypto.randomUUID();
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
function icon(look, className = "icon") {
  const node = make("span", { className });
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + look + '"/></svg>';
  return node;
}
const looks = { play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14", microphone: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" };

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
  try {
    const result = await task();
    say(result || "");
    return true;
  } catch (error) {
    if (error instanceof engine.Cancelled) say("");
    else { console.warn(error); say(error?.message || String(error), true); }
  } finally {
    busy = false;
    document.documentElement.toggleAttribute("data-busy", false);
  }
}

// ---- Opening ----

const bare = name => name.replace(/\.[a-z0-9]{2,7}$/i, "").slice(0, 110) || "Sound";
const isProject = file => /\.cmaudio$/i.test(file.name);
const isSound = file => /^(audio|video)\//.test(file.type) || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|aiff?|mp4|m4v|mov|webm|mkv)$/i.test(file.name);
const trackFor = name => ({ id: uid(), name: name.slice(0, 60), volume: 1, muted: false, solo: false, duck: false });
const clipFor = (source, track, at = 0) => ({ id: uid(), source, track: track.id, start: 0, end: source.sound.length / RATE, at, volume: 1, fadeIn: 0, fadeOut: 0, clean: false });
async function load(files, before = []) {
  const opened = [];
  for (const file of files) opened.push(await engine.open(file, file.name, uid(), [...before, ...opened]));
  return opened;
}
byId("chooser").onchange = event => {
  const files = [...event.target.files];
  event.target.value = "";
  if (files.length) take(files);
};
function take(files) {
  const project = files.find(isProject), good = files.filter(isSound);
  if (project) return work ? say("Close this mix first, then open the project.", true) : openProject(project);
  if (!good.length) return say("Choose a sound or a video. Other kinds of files can’t be opened here.", true);
  return work ? add(good) : start(good);
}
// Each file gets a track of its own, and they all start together.
async function start(files, more = {}) {
  await run(files.length > 1 ? "Opening " + files.length + " sounds…" : "Opening “" + files[0].name + "”…", async () => {
    const sources = await load(files), tracks = sources.map(source => trackFor(bare(source.name)));
    show({ key: uid(), title: bare(files[0].name), sources, tracks, clips: sources.map((source, at) => clipFor(source, tracks[at])), edits: files.length > 1 ? 1 : 0, ...more });
  });
  if (work?.edits) keepSoon();
}
async function add(files, at = player.time, name) {
  const mine = work;
  let added = false;
  await run("Adding…", async () => {
    const sources = await load(files, work.sources);
    if (work !== mine) return;
    work.sources.push(...sources);
    const tracks = sources.map(source => trackFor(name || bare(source.name))), clips = sources.map((source, index) => clipFor(source, tracks[index], exact(at)));
    change(() => { work.tracks.push(...tracks); work.clips.push(...clips); });
    picked = { clip: clips[0].id };
    fitIfNeeded();
    refresh();
    rows.lastElementChild.previousElementSibling.scrollIntoView({ block: "nearest" });
    added = true;
    return "Added on " + (sources.length === 1 ? "a new track" : sources.length + " new tracks") + ", starting at " + clock(at) + ".";
  });
  return added;
}
async function openDrive(id) {
  let file;
  await run("Getting it from Google Drive…", async () => { file = await library.read(id, ({ name, size }) => say("Getting “" + name + "” (" + library.megabytes(size) + ") from Google Drive…")); });
  if (file) await (work ? add([file]) : start([file]));
}
async function fromDrive() {
  let id = null;
  if (!await run("Choose a sound in the Google Drive window.", async () => { id = await connection.pick("audio"); }) || !id) return;
  return openDrive(id);
}
addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files") && account) { event.preventDefault(); document.documentElement.dataset.dropping = ""; } });
addEventListener("dragleave", event => { if (!event.relatedTarget) delete document.documentElement.dataset.dropping; });
addEventListener("drop", event => {
  delete document.documentElement.dataset.dropping;
  if (!event.dataTransfer?.files.length || !account) return;
  event.preventDefault();
  if (!document.querySelector("dialog[open]")) take([...event.dataTransfer.files]);
});

// ---- Moving between the start page and a mix ----

function show(next) {
  work = { saved: 0, past: [], future: [], kept: true, stored: new Set(), recordings: [], ...next };
  // A clip that is chosen shows the handles that trim it.
  picked = work.clips.length ? { clip: work.clips[0].id } : null;
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | Audio studio";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  timeline.scrollLeft = timeline.scrollTop = 0;
  scale = fitted();
  player.use(plan(work));
  player.seek(0);
  refresh();
}
async function leave() {
  if (!work) return;
  const old = work;
  player.clear();
  making?.abort();
  clearTimeout(timer);
  if (old.edits > old.saved) await keep(old);
  // A mix with several tracks stays after saving, because the finished file can't be taken apart again.
  else if (old.clips.length < 2) await library.drop(old.key).catch(() => {});
  if (old.kept) for (const recording of old.recordings) await library.dropParts(recording).catch(() => {});
  work = null;
  for (const id of ["rows", "details"]) byId(id).replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "Audio studio | CM Apps";
  byId("editor").hidden = true;
  editorStatus.hidden = true;
}
addEventListener("popstate", async () => { if (history.state !== "open" && work) { await leave(); showHome(); } });
byId("back").onclick = async () => {
  clearTimeout(timer);
  if (work.edits > work.saved) {
    say("Keeping your changes…");
    await keep(work);
    if (!work.kept && !confirmClose()) return;
  }
  history.back();
};
let closing = 0;
function confirmClose() {
  if (Date.now() - closing < 8000) return true;
  closing = Date.now();
  say("This isn’t saved, and it’s too big for this browser to keep. Save it first, or press ← again to close it anyway.", true);
}

// ---- Changes, undo, and the copy kept in this browser ----

const snapshot = () => ({ tracks: work.tracks.map(track => ({ ...track })), clips: work.clips.map(clip => ({ ...clip })) });
function change(task) {
  work.past.push(snapshot());
  if (work.past.length > 100) work.past.shift();
  work.future = [];
  if (!busy) say("");
  const result = task();
  touched();
  return result;
}
function step(from, to) {
  if (!work[from].length) return;
  work[to].push(snapshot());
  Object.assign(work, work[from].pop());
  if (!currentClip() && !work.tracks.some(track => track.id === picked?.track)) picked = null;
  touched();
  refresh();
}
byId("undo").onclick = () => step("past", "future");
byId("redo").onclick = () => step("future", "past");
function showUndo() { byId("undo").disabled = !work.past.length; byId("redo").disabled = !work.future.length; }

let timer;
function touched() {
  if (!work) return;
  work.edits++;
  showUndo();
  keepSoon();
}
function keepSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => work && keep(work), 900);
}
const describe = file => ({ title: file.title, tracks: file.tracks, clips: file.clips.map(clip => ({ ...clip, source: clip.source.id })) });
// Sounds that undo could still bring back are kept too, but not written into project files.
const usedBy = file => file.sources.filter(source => file.clips.some(clip => clip.source === source));
async function keep(file) {
  const fresh = file.sources.filter(source => !file.stored.has(source.id));
  try {
    if (file.sources.reduce((sum, source) => sum + source.blob.size, 0) > 1e9) throw new Error("Too big to keep.");
    await library.keep({ key: file.key, account, stamp: Date.now(), driveId: file.driveId, sources: file.sources.map(({ id, name }) => ({ id, name })), ...describe(file) }, fresh.map(({ id, blob }) => ({ id, blob })));
    fresh.forEach(source => file.stored.add(source.id));
    file.kept = true;
    for (const recording of file.recordings.splice(0)) await library.dropParts(recording);
  } catch (error) { console.warn(error); file.kept = false; }
}
async function reopen(about, blobs, more) {
  const sources = [];
  for (const { id, name, blob } of blobs) sources.push(await engine.open(blob, name, id, sources));
  const clips = about.clips.map(clip => {
    const source = sources.find(({ id }) => id === clip.source), end = Math.min(clip.end, source.sound.length / RATE);
    return { ...clip, source, end };
  }).filter(clip => clip.end - clip.start >= LEAST);
  for (const source of new Set(clips.filter(clip => clip.clean).map(clip => clip.source))) await engine.clean(source, share => say("Cleaning up “" + source.name + "”… " + Math.floor(share * 100) + "%"));
  show({ key: uid(), title: about.title.slice(0, 120), sources, tracks: about.tracks, clips, edits: 1, ...more });
}
const resume = draft => run("Opening “" + draft.title + "”…", async () => {
  const blobs = [];
  for (const { id, name } of draft.sources.filter(({ id }) => draft.clips.some(clip => clip.source === id))) {
    const found = await library.content(id);
    if (!found) { await library.drop(draft.key); throw new Error("That mix is no longer in this browser."); }
    blobs.push({ id, name, blob: found.blob });
  }
  await reopen(draft, blobs, { key: draft.key, driveId: draft.driveId, stored: new Set(blobs.map(({ id }) => id)) });
});
const openProject = file => run("Opening “" + file.name + "”…", async () => {
  const about = await engine.unpack(file);
  // New names for the sounds, so that opening a project twice doesn't mix up the two copies.
  const names = new Map(about.sources.map(({ id }) => [id, uid()]));
  await reopen({ ...about, clips: about.clips.map(clip => ({ ...clip, source: names.get(clip.source) })) }, about.sources.map(source => ({ ...source, id: names.get(source.id) })));
  keepSoon();
});
addEventListener("beforeunload", event => { if (recording || making || (work && work.edits > work.saved && !work.kept)) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && work && work.edits > work.saved && !making) { clearTimeout(timer); keep(work); } });

// ---- Playing ----

const player = createPlayer({
  moved: showTime,
  stopped(paused) {
    byId("play").replaceChildren(icon(paused ? looks.play : looks.pause));
    byId("play").ariaLabel = paused ? "Play" : "Pause";
    if (work) showTools();
  }
});
byId("play").append(icon(looks.play));
byId("play").onclick = () => player.playing ? player.pause() : player.play();
function showTime(time) {
  if (!work) return;
  const all = total(work.clips), ruler = byId("ruler");
  byId("clock").textContent = clock(time) + " / " + clock(all);
  ruler.ariaValueNow = time.toFixed(1);
  ruler.ariaValueMax = Math.max(all, time).toFixed(1);
  ruler.ariaValueText = clock(time);
  const x = time * scale;
  byId("needle").style.transform = "translateX(" + (HEAD() + x) + "px)";
  if (player.playing && (x < timeline.scrollLeft || x > timeline.scrollLeft + wide() - 40)) timeline.scrollLeft = x - 40;
}

// ---- The timeline ----

// The waves are drawn behind the clips, only where they can be seen, so that long sounds stay quick.
let scale = 50, picked = null, ghost = null;
const HEAD = () => rows.firstElementChild?.querySelector(".lane")?.offsetLeft || 0;
const wide = () => timeline.clientWidth - HEAD();
const headWidth = () => { const probe = make("i"); probe.style.cssText = "position:absolute;width:var(--head)"; timeline.append(probe); const width = probe.offsetWidth; probe.remove(); return width; };
const fitted = () => Math.min(200, (timeline.clientWidth - headWidth() - 30) / Math.max(1, total(work.clips)));
const least = () => Math.min(fitted(), 20), most = 400;
// Zooms out when something new is longer than what was here.
function fitIfNeeded() { if (total(work.clips) * scale > wide() && scale > fitted()) scale = Math.max(fitted(), scale / 4); }
const currentClip = () => work.clips.find(clip => clip.id === picked?.clip);
const currentTrack = () => work.tracks.find(track => track.id === (currentClip()?.track || picked?.track));

function layOut() {
  if (!timeline.clientWidth) return;
  strip.style.width = Math.ceil(headWidth() + Math.max(total(work.clips) * scale + 160, timeline.clientWidth - headWidth())) + "px";
  // Keep the place in the track names and volumes when they are drawn again.
  const active = rows.contains(document.activeElement) && document.activeElement, spot = active && [active.closest(".row")?.dataset.id, active.closest(".clip")?.dataset.id, active.dataset.part];
  const alone = work.tracks.some(track => track.solo);
  rows.replaceChildren(...work.tracks.map(track => {
    const row = make("div", { className: "row" + (currentTrack() === track ? " picked" : "") + ((alone ? !track.solo : track.muted) ? " silent" : "") }), lane = make("div", { className: "lane" }, make("canvas"));
    row.dataset.id = track.id;
    lane.onclick = event => {
      // Letting go after a drag also counts as a click on what is underneath.
      if (event.target !== lane || performance.now() - dropped < 100) return;
      picked = { track: track.id };
      player.seek(timeAt(event));
      refreshPicks();
    };
    clipsOn(work.clips, track.id).forEach((clip, at, all) => lane.append(clipNode(track, clip, at, all.length)));
    row.append(headOf(track), lane);
    return row;
  }), make("div", { className: "new-row" }, make("span", { textContent: "Drag a sound here to give it its own track." })));
  drawAll();
  if (spot?.[0]) {
    const row = rows.querySelector('[data-id="' + spot[0] + '"]');
    (spot[1] ? rows.querySelector('.clip[data-id="' + spot[1] + '"]') : row)?.querySelector('[data-part="' + spot[2] + '"]')?.focus({ preventScroll: true });
  }
}
const timeAt = event => Math.max(0, (event.clientX - strip.getBoundingClientRect().left - HEAD()) / scale);
const part = (node, name) => { node.dataset.part = name; return node; };
function pickTrack(track) { if (currentTrack() !== track || currentClip()) { picked = { track: track.id }; refreshPicks(); } }
function headOf(track) {
  const name = part(make("input", { type: "text", value: track.name, maxLength: 60, ariaLabel: "Track name", autocomplete: "off", spellcheck: false }), "name");
  name.onchange = () => { change(() => { track.name = name.value.trim() || "Track"; }); name.value = track.name; showDetails(); };
  name.onkeydown = event => { if (event.key === "Enter") name.blur(); };
  const toggle = (key, text, about) => part(button(text, () => { change(() => { track[key] = !track[key]; }); refresh(); }, { ariaPressed: String(track[key]), title: about, ariaLabel: text + " " + track.name }), key);
  const head = make("div", { className: "head" }, name, part(slider(track, "volume", 0, 2, "Volume of " + track.name), "volume"), toggle("muted", "Mute", "Silence this track"), toggle("solo", "Solo", "Hear only this track"));
  head.onclick = event => { if (!event.target.closest("button")) pickTrack(track); };
  return head;
}
const percent = value => Math.round(value * 100) + "%";
// One undo step for each time a slider is moved, and the sound follows while it moves.
function slider(thing, key, low, high, label, { step = .01, text = percent, output, also } = {}) {
  const node = make("input", { type: "range", min: low, max: high, step, ariaLabel: label });
  node.value = thing[key];
  node.ariaValueText = text(thing[key]);
  node.title = text(thing[key]) + ". Double-click for the usual setting.";
  let sliding = false;
  node.oninput = () => {
    const value = Number(node.value), set = () => { thing[key] = value; also?.(); };
    if (sliding) { set(); touched(); } else change(set);
    sliding = true;
    node.ariaValueText = text(value);
    if (output) output.textContent = text(value);
    player.use(plan(work));
    drawSoon();
  };
  node.onchange = () => { sliding = false; };
  node.ondblclick = () => { node.value = key === "volume" ? 1 : 0; node.oninput(); node.onchange(); };
  return node;
}
function clipNode(track, clip, at, count) {
  const chosen = picked?.clip === clip.id, node = make("div", { className: "clip" + (chosen ? " picked" : "") });
  node.dataset.id = clip.id;
  putClip(node, clip);
  const face = part(button("", () => {}, { className: "clip-face", ariaPressed: String(chosen),
    ariaLabel: clip.source.name + ", sound " + (at + 1) + " of " + count + " on " + track.name + ", from " + clock(clip.at) + " to " + clock(endOf(clip)) }), "face");
  face.onclick = event => {
    picked = { clip: clip.id };
    if (event.detail) player.seek(timeAt(event));
    refreshPicks();
  };
  face.onpointerdown = event => moveClip(event, node, face, clip);
  node.append(face);
  if (chosen) for (const side of ["start", "end"]) node.append(trimmer(node, clip, side));
  return node;
}
function putClip(node, { at, start, end }) {
  node.style.left = at * scale + "px";
  node.style.width = Math.max(4, (end - start) * scale) + "px";
}

const steps = [.1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
function canvasFor(canvas, width, height) {
  const sharp = Math.min(2, devicePixelRatio || 1), context = canvas.getContext("2d");
  if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) Object.assign(canvas, { width: Math.round(width * sharp), height: Math.round(height * sharp) });
  canvas.style.width = width + "px";
  context.setTransform(sharp, 0, 0, sharp, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}
function drawAll() {
  if (!work || !timeline.clientWidth) return;
  const width = wide(), left = timeline.scrollLeft, context = canvasFor(marks, width, 25), gap = steps.find(value => value * scale >= 64) || 7200;
  context.font = "11px system-ui, sans-serif";
  context.fillStyle = getComputedStyle(marks).color;
  for (let time = Math.max(0, Math.floor(left / scale / gap)) * gap; time * scale - left < width; time += gap) {
    const x = Math.round(time * scale - left) + .5;
    context.fillRect(x, 16, 1, 9);
    if (x < width - 34) context.fillText(clock(time, gap < 1), x + 4, 18);
  }
  for (const row of rows.querySelectorAll(".row")) {
    const canvas = row.querySelector("canvas"), height = row.querySelector(".lane").clientHeight, track = work.tracks.find(({ id }) => id === row.dataset.id), waves = canvasFor(canvas, width, height);
    if (track) for (const clip of clipsOn(work.clips, track.id)) if (ghost?.id !== clip.id || ghost.start !== undefined) drawClip(waves, ghost?.id === clip.id ? { ...clip, ...ghost } : clip, track.volume, left, width, height);
  }
}
function drawClip(context, clip, loudness, left, width, height) {
  const x = clip.at * scale - left, long = Math.max(3, lengthOf(clip) * scale - 1), top = 5, tall = height - 10, middle = top + tall / 2;
  if (x > width || x + long < 0) return;
  context.save();
  context.beginPath();
  context.roundRect(x, top, long, tall, 8);
  context.clip();
  context.fillStyle = clip.clean ? "#235a78" : "#1f6b57";
  context.fillRect(x, top, long, tall);
  const { peaks } = soundOf(clip), perPixel = RATE / CELL / scale, first = clip.start * RATE / CELL, volume = clip.volume * loudness;
  context.fillStyle = "#cdeede";
  for (let at = Math.max(0, Math.floor(-x)), last = Math.min(long, width - x); at < last; at++) {
    const from = Math.floor(first + at * perPixel), until = Math.max(from + 1, Math.floor(first + (at + 1) * perPixel));
    let peak = 0;
    for (let cell = from; cell < until; cell++) if (peaks[cell] > peak) peak = peaks[cell];
    const time = at / scale, after = lengthOf(clip) - time;
    let fade = 1;
    if (time < clip.fadeIn) fade *= Math.sin(time / clip.fadeIn * Math.PI / 2) ** 2;
    if (after < clip.fadeOut) fade *= Math.sin(Math.max(0, after) / clip.fadeOut * Math.PI / 2) ** 2;
    const half = Math.max(.5, Math.min(1, peak * volume * fade) ** .7 * (tall / 2 - 3));
    context.fillRect(x + at, middle - half, 1, half * 2);
  }
  if (long > 70) {
    context.font = "600 11px system-ui, sans-serif";
    const text = bare(clip.source.name) + (clip.clean ? " (cleaned up)" : ""), room = long - 24, start = Math.max(x, 0) + 14;
    let shown = text;
    while (shown.length > 1 && context.measureText(shown + "…").width > room) shown = shown.slice(0, -1);
    if (shown !== text) shown += "…";
    context.fillStyle = "#0b2b22b0";
    context.fillRect(start - 4, top + 3, context.measureText(shown).width + 8, 16);
    context.fillStyle = "#fff";
    context.fillText(shown, start, top + 15);
  }
  context.restore();
}
let frame;
function drawSoon() { cancelAnimationFrame(frame); frame = requestAnimationFrame(drawAll); }
timeline.addEventListener("scroll", drawSoon);
// Only the width matters. Messages above the tracks change the height, sometimes in the middle of a click.
let laidOut = 0;
new ResizeObserver(() => { if (work && timeline.clientWidth !== laidOut) { laidOut = timeline.clientWidth; layOut(); showTime(player.time); } }).observe(timeline);

let dropped = 0;
function drag(event, move, done) {
  const node = event.currentTarget, from = event.clientX, down = event.clientY, origin = timeline.scrollLeft;
  let far = false;
  if (event.button) return;
  node.setPointerCapture(event.pointerId);
  const moving = next => {
    const box = timeline.getBoundingClientRect();
    if (Math.hypot(next.clientX - from, next.clientY - down) > 3) far = true;
    if (!far) return;
    // Near an edge, the timeline moves along.
    if (next.clientX > box.right - 30) timeline.scrollLeft += 14; else if (next.clientX < box.left + HEAD() + 20) timeline.scrollLeft -= 14;
    move(next.clientX - from + timeline.scrollLeft - origin, next);
  };
  const finish = next => { for (const type of ["pointermove", "pointerup", "pointercancel"]) node.removeEventListener(type, type === "pointermove" ? moving : finish); if (far) dropped = performance.now(); done(far && next.type === "pointerup"); };
  node.addEventListener("pointermove", moving);
  node.addEventListener("pointerup", finish);
  node.addEventListener("pointercancel", finish);
}
// Close to the red line, the start or another sound's edge, a dragged edge jumps to it.
function snap(time, clip, ...edges) {
  const near = [0, player.time, ...work.clips.filter(other => other !== clip).flatMap(other => [other.at, endOf(other)])], reach = 8 / scale;
  let best = null;
  for (const edge of edges) for (const place of near) { const by = place - (time + edge); if (Math.abs(by) < reach && (best === null || Math.abs(by) < Math.abs(best))) best = by; }
  return time + (best || 0);
}
function moveClip(event, node, face, clip) {
  if (event.pointerType === "touch" && picked?.clip !== clip.id) return;
  let at = clip.at, target = null;
  drag(event, (x, { clientY }) => {
    ghost = { id: clip.id };
    at = Math.max(0, snap(clip.at + x / scale, clip, 0, lengthOf(clip)));
    putClip(node, { ...clip, at });
    const over = [...rows.children].find(row => { const box = row.getBoundingClientRect(); return clientY >= box.top && clientY < box.bottom; }) || (clientY > rows.getBoundingClientRect().bottom ? rows.lastElementChild : null);
    target = over;
    for (const row of rows.children) row.classList.toggle("target", row === over);
    // The clip is drawn on its own row, moved over the one it would land on.
    node.style.transform = over ? "translateY(" + (over.getBoundingClientRect().top - node.closest(".row").getBoundingClientRect().top) + "px)" : "";
    node.classList.add("moving");
    byId("clock").textContent = "Starts at " + clock(at);
    drawSoon();
  }, good => {
    // A plain click hasn't moved anything, and drawing again now would lose it.
    if (!ghost) return;
    ghost = null;
    if (!good) return refresh();
    // The click that follows a drag would move the red line.
    face.onclick = null;
    let id = target?.dataset.id || clip.track;
    change(() => {
      if (target?.classList.contains("new-row")) { const track = trackFor(bare(clip.source.name)); work.tracks.push(track); id = track.id; }
      clip.at = free(work.clips, id, lengthOf(clip), at, clip);
      clip.track = id;
    });
    picked = { clip: clip.id };
    refresh();
    byId("announce").textContent = "Moved to " + clock(clip.at) + " on " + currentTrack().name + ".";
  });
}
function trim(clip, side, time) {
  change(() => Object.assign(clip, trimmed(work.clips, clip, side, time)));
  refresh();
  byId("announce").textContent = "The sound is now " + clock(lengthOf(clip)) + " long.";
}
function trimmer(node, clip, side) {
  const handle = part(button("", null, { className: "handle " + side, ariaLabel: side === "start" ? "Trim the start" : "Trim the end", title: side === "start" ? "Drag to trim the start" : "Drag to trim the end" }), side);
  handle.onpointerdown = event => {
    event.preventDefault();
    event.stopPropagation();
    let time;
    drag(event, x => {
      const edge = snap((side === "start" ? clip.at : endOf(clip)) + x / scale, clip, 0);
      time = clip.start + edge - clip.at;
      ghost = { id: clip.id, start: clip.start, end: clip.end, at: clip.at, ...trimmed(work.clips, clip, side, time) };
      putClip(node, ghost);
      byId("clock").textContent = clock(ghost.end - ghost.start) + " long";
      drawSoon();
    }, good => { if (!ghost) return; ghost = null; if (good) trim(clip, side, time); else refresh(); });
  };
  handle.onkeydown = event => {
    const way = { ArrowLeft: -.1, ArrowRight: .1 }[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    trim(clip, side, clip[side] + way);
  };
  return handle;
}

const ruler = byId("ruler");
ruler.onpointerdown = event => {
  if (event.button) return;
  ruler.setPointerCapture(event.pointerId);
  const seek = next => player.seek(timeAt(next));
  seek(event);
  ruler.onpointermove = seek;
  ruler.onpointerup = ruler.onpointercancel = () => { ruler.onpointermove = null; };
};
function nudge(event) {
  const by = event.shiftKey ? 1 : .1, to = { ArrowLeft: player.time - by, ArrowRight: player.time + by, Home: 0, End: total(work.clips) }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  player.seek(to);
  const x = player.time * scale;
  if (x < timeline.scrollLeft || x > timeline.scrollLeft + wide() - 40) timeline.scrollLeft = x - wide() / 2;
}
function zoomTo(next) {
  const x = player.time * scale - timeline.scrollLeft, middle = x > 0 && x < wide() ? x : wide() / 2, time = (timeline.scrollLeft + middle) / scale;
  scale = Math.min(most, Math.max(least(), next));
  layOut();
  timeline.scrollLeft = time * scale - middle;
  drawAll();
  showTime(player.time);
  showTools();
}

// ---- Tools ----

// The clip to work on: the chosen one, or the one under the red line on the chosen track.
const under = clip => player.time > clip.at + 1e-6 && player.time < endOf(clip) - 1e-6;
const target = () => currentClip() || work.clips.find(clip => under(clip) && (!currentTrack() || clip.track === currentTrack().id));
const cuttable = () => { const chosen = currentClip(); return chosen && under(chosen) ? chosen : work.clips.find(clip => under(clip) && clip.track === (currentTrack()?.id ?? clip.track)); };
const trimHere = side => { const clip = cuttable(); picked = { clip: clip.id }; trim(clip, side, clip.start + player.time - clip.at); };
const tools = {
  record: ["Record", looks.microphone, "Record on a new track", () => askToRecord()],
  add: ["Add sound", "M12 5v14M5 12h14", "Add a sound or a video’s sound on a new track", () => byId("chooser").click()],
  split: ["Split", "M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4", "Cut the sound in two at the red line (S)", () => {
    const clip = cuttable(), time = player.time, id = uid(), near = Math.min(time - clip.at, endOf(clip) - time) < LEAST;
    if (near) return say("Move away from the edge of the sound to split it.");
    change(() => split(work.clips, clip, time, id));
    picked = { clip: id };
    refresh();
  }],
  start: ["Start here", "M5 4v16M9 12h11M14 7l-5 5 5 5", "Remove everything in this sound before the red line", () => trimHere("start")],
  end: ["End here", "M19 4v16M15 12H4M10 7l5 5-5 5", "Remove everything in this sound after the red line", () => trimHere("end")],
  copy: ["Copy", "M8 8h12v12H8zM16 8V4H4v12h4", "Put a copy after this sound", () => {
    const clip = target(), twin = { ...clip, id: uid() };
    change(() => { twin.at = free(work.clips, clip.track, lengthOf(clip), endOf(clip)); work.clips.push(twin); });
    picked = { clip: twin.id };
    refresh();
  }],
  silences: ["Cut silences", "M3 12h3M18 12h3M9 7v10M15 7v10M12 4v16", "Take out long pauses", () => {
    const clip = target(), before = snapshot(), at = before.clips.find(({ id }) => id === clip.id), cut = cutSilences(before.clips, at, uid);
    if (!cut) return say("There are no long silences in this sound.");
    change(() => Object.assign(work, before));
    picked = { clip: cut.pieces[0].id };
    refresh();
    say("Took out " + clock(cut.removed) + " of silence in " + (cut.pieces.length > 1 ? cut.pieces.length + " pieces" : "one piece") + ". Undo brings it back.");
  }],
  gap: ["Close gap", "M4 4v16M20 4v16M8 12h8M10 9l-3 3 3 3M14 9l3 3-3 3", "Move this sound against the one before it, with everything after it on the track", () => { const clip = target(); change(() => closeGap(work.clips, clip)); refresh(); }],
  remove: ["Remove", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", "Remove this sound (Delete)", () => { const clip = currentClip(); change(() => { work.clips = work.clips.filter(other => other !== clip); }); picked = { track: clip.track }; refresh(); }]
};
for (const [name, [text, look, about, act]] of Object.entries(tools)) {
  const node = make("button", { type: "button", title: about, onclick: act }, icon(look), make("span", { textContent: text }));
  node.dataset.tool = name;
  byId("tools").append(node);
  if (name === "add") byId("tools").append(make("span", { className: "gap" }));
}
byId("tools").append(make("span", { className: "gap" }), make("span", { className: "views", role: "group", ariaLabel: "Timeline zoom" },
  button("−", () => zoomTo(scale / 1.8), { id: "zoom-out", ariaLabel: "Zoom the timeline out" }), button("Fit", () => { zoomTo(fitted()); timeline.scrollLeft = 0; }, { id: "zoom-fit", title: "Show everything" }), button("+", () => zoomTo(scale * 1.8), { id: "zoom-in", ariaLabel: "Zoom the timeline in" })));
function showTools() {
  const clip = target(), cut = cuttable(), row = clip && clipsOn(work.clips, clip.track), before = clip && row[row.indexOf(clip) - 1];
  const off = { split: !cut, start: !cut, end: !cut, copy: !clip, silences: !clip, gap: !clip || clip.at - (before ? endOf(before) : 0) < .001, remove: !currentClip(), record: !recorder.possible() };
  for (const node of byId("tools").querySelectorAll("[data-tool]")) node.disabled = Boolean(off[node.dataset.tool]);
  byId("play").disabled = !work.clips.length;
  byId("zoom-out").disabled = scale <= least() * 1.001;
  byId("zoom-in").disabled = scale >= most * .999;
}
// Split, Start here and End here depend on the moment, which changes many times a second while playing.
for (const type of ["pointerup", "keyup"]) document.addEventListener(type, () => work && requestAnimationFrame(() => work && showTools()));
setInterval(() => { if (work && player.playing) showTools(); }, 400);

function refresh() {
  player.use(plan(work));
  layOut();
  showTime(player.time);
  showDetails();
  showTools();
  showUndo();
}
function refreshPicks() { layOut(); showDetails(); showTools(); }

// ---- What is chosen ----

const seconds = value => value ? Number(value).toFixed(1) + " s" : "None";
function field(label, thing, key, high, options) {
  const text = options?.text || percent, output = make("output", { textContent: text(thing[key]) });
  return make("label", { className: "field" }, label, make("span", {}, part(slider(thing, key, 0, high, label, { ...options, output }), "detail-" + key), output));
}
function check(label, on, act, name) {
  const box = part(make("input", { type: "checkbox", checked: on }), name);
  box.onchange = () => act(box.checked);
  return make("label", { className: "check" }, box, label);
}
function showDetails() {
  const box = byId("details"), clip = currentClip(), track = currentTrack(), focus = box.contains(document.activeElement) && document.activeElement.dataset.part;
  if (!track) { box.replaceChildren(make("p", { textContent: "Choose a sound to change its volume, fades and more." })); return; }
  const list = [];
  if (clip) {
    const longest = Math.min(15, Math.floor(lengthOf(clip) * 10) / 10), volume = field("Volume", clip, "volume", 4), at = part(make("input", { type: "text", value: clock(clip.at), autocomplete: "off" }), "at");
    volume.lastChild.append(part(button("Even out", () => { change(() => { clip.volume = Math.round(evenVolume(clip) * 100) / 100; }); refresh(); }, { className: "small", title: "Set the volume so this is about as loud as other sounds evened out" }), "even"));
    at.onchange = () => {
      const typed = readClock(at.value);
      if (typed === null) { at.value = clock(clip.at); return say("Type a time such as 1:05 or 0:07.5."); }
      change(() => { clip.at = free(work.clips, clip.track, lengthOf(clip), typed, clip); });
      refresh();
    };
    const row = part(make("select", {}, ...work.tracks.map(({ id, name }) => make("option", { value: id, textContent: name })), make("option", { value: "", textContent: "New track" })), "track");
    row.value = clip.track;
    row.onchange = () => {
      change(() => {
        let id = row.value;
        if (!id) { const fresh = trackFor(bare(clip.source.name)); work.tracks.push(fresh); id = fresh.id; }
        clip.at = free(work.clips, id, lengthOf(clip), clip.at, clip);
        clip.track = id;
      });
      refresh();
    };
    list.push(make("strong", { textContent: clip.source.name }), volume, field("Fade in", clip, "fadeIn", longest, { step: .1, text: seconds }), field("Fade out", clip, "fadeOut", longest, { step: .1, text: seconds }),
      make("label", { className: "field" }, "Starts at", at), make("label", { className: "field" }, "Track", row), check("Clean up background noise", clip.clean, on => cleanUp(clip, on), "clean"));
  } else list.push(make("strong", { textContent: track.name }));
  if (work.tracks.length > 1) list.push(check("Quieter while other tracks talk", track.duck, on => { change(() => { track.duck = on; }); refresh(); }, "duck"));
  if (!clip) list.push(part(button("Remove track", () => { change(() => { work.tracks = work.tracks.filter(other => other !== track); work.clips = work.clips.filter(other => other.track !== track.id); }); picked = null; refresh(); }, { className: "small" }), "remove-track"));
  box.replaceChildren(...list);
  if (focus) box.querySelector('[data-part="' + focus + '"]')?.focus({ preventScroll: true });
}
// The pieces of one recording are cleaned up together, so they sound alike.
async function cleanUp(clip, on) {
  if (on && !clip.source.clean) await run("Cleaning up the sound…", () => engine.clean(clip.source, share => say("Cleaning up the sound… " + Math.floor(share * 100) + "%")));
  if (!work?.clips.includes(clip)) return;
  if (!on || clip.source.clean) change(() => { for (const piece of work.clips) if (piece.source === clip.source && piece.track === clip.track) piece.clean = on; });
  refresh();
}

// ---- Saving ----

const safe = name => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Sound";
function send(blob, name) {
  const url = URL.createObjectURL(blob), link = make("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 600000);
}
const closeSave = () => { byId("save").open = false; };
const kind = byId("kind");
byId("save").ontoggle = () => {
  if (!byId("save").open || !work) return;
  player.pause();
  kind.value = work.format ||= window.cmLayout.setting("format");
  showEstimate();
};
kind.onchange = () => { work.format = kind.value; showEstimate(); };
function showEstimate() {
  const length = total(work.clips);
  for (const id of ["download", "save-drive", "to-video", "to-podcast", "save-project"]) byId(id).disabled = !length;
  byId("save-note").textContent = length ? clock(length, false) + " long, about " + library.megabytes(length * (kind.value === "mp3" ? 24000 : RATE * 4)) + "." : "Add or record a sound first.";
}

const makingDialog = byId("making-dialog");
let making = null;
function progress(share, text) {
  byId("making-bar").value = share;
  if (byId("making-note").textContent !== text) byId("making-note").textContent = text;
}
byId("making-cancel").onclick = () => making?.abort();
makingDialog.oncancel = event => { event.preventDefault(); making?.abort(); };
// Makes the finished sound, unless the same one was just made, then hands it on.
async function finished(type, use, bitrate) {
  const mine = work, edits = work.edits, key = edits + type + (bitrate || "");
  player.pause();
  clearTimeout(timer);
  making = new AbortController();
  const { signal } = making;
  byId("making-heading").textContent = "Making your sound";
  progress(0, "Starting…");
  makingDialog.showModal();
  try {
    if (mine.done?.key !== key) mine.done = { key, blob: await engine.make(plan(mine), type, share => progress(share, Math.floor(share * 100) + "%"), signal, bitrate) };
    const result = await use(mine.done.blob, safe(mine.title) + "." + type, signal);
    window.cmConfetti?.rain();
    // Changes made since are still unsaved.
    mine.saved = edits;
    if (mine.clips.length > 1) keep(mine);
    return result;
  } catch (error) { if (signal.aborted) throw new engine.Cancelled(); throw error; }
  finally { making = null; makingDialog.close(); if (mine.edits > mine.saved) keepSoon(); }
}
byId("download").onclick = () => { closeSave(); run("", () => finished(kind.value, (blob, name) => { send(blob, name); return "Downloaded “" + name + "”."; })); };
const driveLink = (id, text) => make("a", { href: "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/view", target: "_blank", rel: "noopener", textContent: text });
byId("save-drive").onclick = () => {
  closeSave();
  run("Connecting to Google Drive…", async () => {
    // Asked for first, because browsers only allow Google's window right after a click.
    if (!await connection.resume()) await connection.connect();
    return finished(kind.value, async (blob, name, signal) => {
      byId("making-heading").textContent = "Saving to Google Drive";
      progress(0, "Sending " + library.megabytes(blob.size) + "…");
      const mine = work, saved = await library.save(mine.driveId, name, blob, share => progress(share, Math.floor(share * 100) + "% sent. Keep this tab open."), signal);
      mine.driveId = saved.id;
      return ["Saved “" + saved.name + "” to Google Drive. ", driveLink(saved.id, "Open it there"), "."];
    });
  });
};
function handTo(app, type, bitrate) {
  closeSave();
  // Opened first, because browsers only allow a new tab right after a click.
  const other = openApp(app);
  if (!other) return say("Your browser blocked the " + app + " tab. Allow popups for this site and try again.", true);
  run("", () => finished(type, async (blob, name, signal) => {
    byId("making-heading").textContent = "Sending it to " + app;
    progress(1, "Waiting for " + app + " in the other tab. If it asks you to sign in, do that there.");
    await handOver(other, blob, bare(name), signal);
    return "Your sound is in the " + app + " tab.";
  }, bitrate)).finally(other.stop);
}
byId("to-video").onclick = () => handTo("Video", "wav");
// A usual size for podcasts, so episodes download quickly and more of them fit.
byId("to-podcast").onclick = () => handTo("Podcast", "mp3", 128000);
byId("save-project").onclick = () => {
  closeSave();
  const name = safe(work.title) + ".cmaudio";
  send(engine.pack(describe(work), usedBy(work)), name);
  work.saved = work.edits;
  say("Downloaded “" + name + "”. Open it here with Open a sound.");
};
title.oninput = () => { work.title = title.value.trim() || "Sound"; document.title = work.title + " | Audio studio"; touched(); };
title.onblur = () => { if (work) title.value = work.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { closeSave(); byId("save").firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("input:not([type=range], [type=checkbox]), select"), sliding = event.target.matches?.("[type=range]");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "s") { event.preventDefault(); byId("save").open = true; byId("download").focus(); return; }
    // Boxes being typed in have their own undo.
    if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
    return;
  }
  if (typing || event.altKey || event.target.closest?.("#save, .site-header")) return;
  if (event.key === " " && (!event.target.closest?.("button, summary, a, [type=checkbox]") || event.target.closest(".clip-face"))) { event.preventDefault(); byId("play").click(); }
  else if (letter === "s") byId("tools").querySelector('[data-tool="split"]').click();
  else if (event.key === "Delete" || event.key === "Backspace") byId("tools").querySelector('[data-tool="remove"]').click();
  else if (!sliding) nudge(event);
});

// ---- Recording ----

const recordDialog = byId("record-dialog"), recordingDialog = byId("recording-dialog");
let recording = null, loudest = 0;
async function askToRecord() {
  player.pause();
  const kinds = [...recordDialog.querySelectorAll("[name=record-what]")];
  if (!kinds.some(choice => choice.checked)) kinds.find(({ value }) => value === window.cmLayout.setting("recording")).checked = true;
  byId("along-row").hidden = !work?.clips.length;
  const list = await recorder.microphones(), before = byId("microphone").value;
  byId("microphone").replaceChildren(make("option", { value: "", textContent: "The usual one" }), ...list.map(({ deviceId, label }) => make("option", { value: deviceId, textContent: label })));
  byId("microphone").value = list.some(({ deviceId }) => deviceId === before) ? before : "";
  byId("microphone-row").hidden = list.length < 2;
  recordDialog.showModal();
}
recordDialog.querySelector("[data-close]").onclick = () => recordDialog.close("");
recordDialog.querySelector("form").onsubmit = event => {
  event.preventDefault();
  recordDialog.close();
  const choice = { device: byId("microphone").value, natural: recordDialog.querySelector("[name=record-what]:checked").value === "music", along: Boolean(work?.clips.length) && byId("along").checked };
  run("Allow the microphone if your browser asks.", async () => {
    recording = await recorder.start(choice, player, account, { heard: loud => { loudest = Math.max(loudest, loud); }, ended: recorded });
    tickRecording();
    recordingDialog.showModal();
  });
};
let ticking, awake;
function tickRecording() {
  clearTimeout(ticking);
  if (!recording) return;
  const time = clock(recording.elapsed(), false), high = loudest > .98;
  byId("recording-clock").textContent = time;
  byId("recording-state").textContent = recording.paused ? "Paused" : "Recording";
  byId("recording-pause").textContent = recording.paused ? "Resume" : "Pause";
  byId("recording-note").textContent = high ? "That was too loud. Move back a little from the microphone." : recording.quiet && recording.elapsed() > 3 ? "Nothing is being heard yet. Check that the right microphone is on and not muted." : recording.along ? "The other sounds are playing. Keep this tab open." : "Keep this tab open.";
  recordingDialog.toggleAttribute("data-paused", recording.paused);
  byId("meter").style.width = 100 - Math.min(100, Math.max(0, 100 + 20 * Math.log10(loudest + 1e-6) * 1.8)) + "%";
  loudest *= .55;
  document.title = (recording.paused ? "Paused " : "● ") + time + " | Audio studio";
  awake ||= navigator.wakeLock?.request("screen").catch(() => null);
  ticking = setTimeout(tickRecording, 100);
}
byId("recording-pause").onclick = () => { recording.pause(); tickRecording(); };
byId("recording-stop").onclick = () => recording.stop();
recordingDialog.oncancel = event => event.preventDefault();
async function recorded({ id, file, origin, problem }) {
  recording = null;
  recordingDialog.close();
  Promise.resolve(awake).then(lock => lock?.release());
  awake = null;
  document.title = (work ? work.title + " | Audio studio" : "Audio studio | CM Apps");
  if (!file) return say(problem ? "The recording stopped: " + problem.message : "Nothing was recorded.", true);
  await openRecording(id, file, origin);
}
async function openRecording(id, file, origin) {
  if (work) {
    if (await add([file], origin, "Recording " + (work.tracks.filter(track => /^Recording\b/.test(track.name)).length + 1))) { work.recordings.push(id); keepSoon(); player.seek(origin); return; }
  } else { await start([file], { edits: 1, recordings: [id] }); if (work) return; }
  // Better a recording outside the mix than none.
  send(file, file.name);
  say("The recording couldn’t be opened here, so it was downloaded as it is.", true);
}

// ---- Beats sent from Beat maker ----

// It answers the same way that Video answers Audio studio, so change to-audio.js in beats-pages along with this.
const BEATS = "https://beats.charlesmaus.com", taken = new Map();
let waiting = null;
const beatStart = () => { const { title: name, files } = waiting; waiting = null; showWaiting(); return start(files, { title: name, edits: 1 }); };
async function beatInto() {
  const { title: name, files } = waiting;
  waiting = null;
  showWaiting();
  if (await add(files, 0)) say("Added “" + name + "” from Beat maker at the start of this mix.");
}
function showWaiting() {
  byId("waiting").hidden = !waiting;
  if (waiting) byId("waiting").replaceChildren(make("p", { textContent: "“" + waiting.title + "” from Beat maker is ready. Start a new mix with it, or open one of your mixes below to add it there." }), button("Start a new mix", beatStart, { className: "primary" }));
}
async function meetBeats(mixes) {
  if (new URLSearchParams(location.search).get("from") !== "beats") return;
  const maker = window.opener;
  if (!maker) { history.replaceState(history.state, "", location.pathname); return say("The beat couldn’t be passed on by itself. Download it in Beat maker, then open it here.", true); }
  let tries = 0;
  const ask = () => { if (tries++ > 60) return clearInterval(asking); try { maker.postMessage({ type: "cm-beats-ready" }, BEATS); } catch {} };
  const asking = setInterval(ask, 1000);
  addEventListener("message", ({ origin, source, data }) => {
    if (origin !== BEATS || source !== maker || data?.type !== "cm-beats" || typeof data.id !== "string") return;
    clearInterval(asking);
    const answer = problem => source.postMessage(problem ? { type: "cm-beats-error", id: data.id, message: problem } : { type: "cm-beats-done", id: data.id }, BEATS);
    if (taken.has(data.id)) return answer(taken.get(data.id));
    const { files } = data, good = Array.isArray(files) && files.length > 0 && files.length <= 16 && files.every(one => one?.file instanceof Blob && one.file.type.startsWith("audio/"));
    const problem = !good ? "That isn’t a beat." : files.reduce((sum, { file }) => sum + file.size, 0) > 1e9 ? "That beat is over 1 GB, which is too big. Send a shorter one, or everything on one track." : "";
    taken.set(data.id, problem);
    history.replaceState(history.state, "", location.pathname);
    answer(problem);
    if (problem) return say(problem, true);
    const tidy = (value, usual) => (String(value || usual).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || usual).slice(0, 100);
    waiting = { title: tidy(data.name, "Beat"), files: files.map(({ name, file }) => new File([file], tidy(name, "Sound") + ".wav", { type: file.type })) };
    if (work && !busy) return beatInto();
    if (!work && !busy && !mixes) return beatStart();
    showWaiting();
  });
  ask();
}

// ---- The start page ----

const starts = [
  ["Record", "Your voice, a podcast or an instrument", looks.microphone, () => askToRecord()],
  ["Open a sound", "Trim it, clean it up or mix several. Videos work too", "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", () => byId("chooser").click()],
  ["Open from Google Drive", "Choose a sound you keep there", "M4 7h6l2 3h8v9H4z", () => fromDrive()]
];
for (const [name, about, look, open] of starts) {
  if (name === "Record" && !recorder.possible()) continue;
  byId("starts").append(make("button", { type: "button", onclick: open }, icon(look, "start-icon"), make("strong", { textContent: name }), make("small", { textContent: about })));
}

const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
let met = false;
async function showHome() {
  byId("home").hidden = false;
  const [mixes, cutOff] = await Promise.all([library.mixes(account).catch(() => []), library.cutOff(account).catch(() => [])]);
  const list = () => {
    if (work) return;
    const row = (name, about, open, ...more) => make("li", {}, make("button", { type: "button", className: "file", onclick: open }, make("strong", { textContent: name }), make("small", { textContent: about })), ...more);
    const until = stamp => "Kept in this browser until " + day(stamp + library.KEEP);
    byId("files").replaceChildren(
      ...cutOff.map(({ recording, stamp }) => row("Recording that was cut off", until(stamp), () => recover(recording),
        button("Discard", async () => { await library.dropParts(recording).catch(() => {}); showHome(); }, { ariaLabel: "Discard the recording that was cut off" }))),
      ...mixes.map(draft => row(draft.title, (draft.tracks.length > 1 ? draft.tracks.length + " tracks. " : "") + until(draft.stamp), async () => { await resume(draft); if (work && waiting) await beatInto(); },
        button("Discard", async () => { await library.drop(draft.key).catch(() => {}); showHome(); }, { ariaLabel: "Discard " + draft.title }))),
      ...driveFiles.map(file => row(bare(file.name), "In Google Drive, " + day(file.modifiedTime), () => openDrive(file.id), make("span", { className: "row-link" }, driveLink(file.id, "View")))));
    byId("saved-audio").hidden = !byId("files").children.length;
  };
  list();
  if (!met) { met = true; meetBeats(mixes.length); }
  try {
    if (!await connection.resume()) return;
    driveFiles = await library.list();
    list();
  } catch (error) { console.warn(error); }
}
async function recover(id) {
  const parts = await library.partsOf(id).catch(() => []);
  if (!parts.length) return showHome();
  await openRecording(id, await recorder.fileFrom(parts.map(({ data }) => data), parts[0].rate), 0);
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  if (work) work.saved = Infinity;
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
if (history.state === "open") history.replaceState(null, "");
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    // Someone signed out here on purpose, so leave nothing of theirs behind for the next person.
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) library.clear().catch(() => {});
    status.append("Audio studio is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  if (!engine.works()) {
    status.textContent = "This browser can’t edit sound. Use a current version of Chrome, Edge, Safari or Firefox.";
    return;
  }
  cmSession.navigationAccess().then(access => { for (const app of ["video", "podcast"]) if (access && !access.appAccess[app]) byId("to-" + app).hidden = true; });
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
