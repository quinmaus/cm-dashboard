// The start page, the editor, screen recording and saving.
import * as connection from "./google-drive.js";
import * as library from "./library.js";
import * as engine from "./engine.js";
import * as recorder from "./recorder.js";
import { player as createPlayer } from "./player.js";
import { place, total, shown, setTimes, split, locate, lengthOf, clock, readClock, subtitles, draw } from "./timeline.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title");
const strip = byId("strip"), timeline = byId("timeline"), film = byId("film"), words = byId("words");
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
const looks = { play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14" };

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

const bare = name => name.replace(/\.[a-z0-9]{2,4}$/i, "").slice(0, 110) || "Video";
const isVideo = file => file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name);
const clipOf = source => ({ id: uid(), source, start: 0, end: source.duration, muted: false });
async function load(files) {
  const opened = [];
  try {
    for (const file of files) opened.push(await engine.open(file, file.name, uid()));
    return opened;
  } catch (error) { opened.forEach(engine.close); throw error; }
}
byId("chooser").onchange = event => {
  const files = [...event.target.files];
  event.target.value = "";
  if (files.length) take(files);
};
function take(files) {
  const good = files.filter(isVideo);
  if (!good.length) return say("Choose a video. Other kinds of files can’t be opened here.", true);
  return work ? add(good) : start(good);
}
async function start(files, more = {}) {
  await run(files.length > 1 ? "Opening " + files.length + " videos…" : "Opening “" + files[0].name + "”…", async () => {
    const sources = await load(files);
    show({ key: uid(), title: bare(files[0].name), sources, clips: sources.map(clipOf), captions: [], edits: files.length > 1 ? 1 : 0, ...more });
  });
  if (work?.edits) keepSoon();
}
async function add(files) {
  const mine = work;
  await run("Adding…", async () => {
    const sources = await load(files);
    if (work !== mine) return sources.forEach(engine.close);
    const at = total(work.clips);
    work.sources.push(...sources);
    change(() => work.clips.push(...sources.map(clipOf)));
    watchPictures(sources);
    notices();
    picked = { clip: work.clips.at(-sources.length).id };
    refresh(at);
    return sources.length === 1 ? "Added at the end." : "Added " + sources.length + " videos at the end.";
  });
}
async function openDrive(id) {
  let file;
  await run("Getting it from Google Drive…", async () => { file = await library.read(id, ({ name, size }) => say("Getting “" + name + "” (" + library.megabytes(size) + ") from Google Drive…")); });
  if (file) await (work ? add([file]) : start([file]));
}
async function fromDrive() {
  let id = null;
  if (!await run("Choose a video in the Google Drive window.", async () => { id = await connection.pick("video"); }) || !id) return;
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

// ---- Moving between the start page and a video ----

function show(next) {
  work = { saved: 0, past: [], future: [], kept: true, stored: new Set(), ...next };
  // A clip that is chosen shows the handles that trim it.
  picked = { clip: work.clips[0].id };
  zoom = 1;
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | Video";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  timeline.scrollLeft = 0;
  notices();
  refresh(0);
  watchPictures(work.sources);
}
// Pictures for the timeline are read one video at a time, so that playing stays smooth.
let reading = Promise.resolve();
function watchPictures(sources) {
  for (const source of sources) reading = reading.then(() => source.closed || engine.pictures(source, 96, drawFilmSoon));
}
async function leave() {
  if (!work) return;
  const old = work;
  player.clear();
  making?.abort();
  clearTimeout(timer);
  if (old.edits > old.saved) await keep(old);
  else {
    await library.drop(old.key).catch(() => {});
    if (old.recording) await library.dropParts(old.recording).catch(() => {});
  }
  work = null;
  for (const id of ["clips", "bars", "captions", "notices"]) byId(id).replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "Video | CM Apps";
  byId("editor").hidden = true;
  editorStatus.hidden = true;
  old.sources.forEach(engine.close);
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
function notices() {
  const { sources } = work, list = sources.filter(source => source.silent).map(source => "This browser can’t play the sound in “" + source.name + "”, so it will be silent.");
  const shape = source => source.width / source.height, first = work.clips[0].source;
  if (sources.some(source => Math.abs(shape(source) / shape(first) - 1) > .02)) list.push("These videos have different shapes. The finished video takes the shape of the first clip, with black bars where another doesn’t fill it.");
  const said = work.dismissed ||= new Set();
  byId("notices").replaceChildren(...list.filter(text => !said.has(text)).map(text => {
    const line = make("p", { className: "notice" }, text);
    line.append(button("×", () => { said.add(text); line.remove(); }, { ariaLabel: "Dismiss" }));
    return line;
  }));
}

// ---- Changes, undo, and the copy kept in this browser ----

const snapshot = () => ({ clips: work.clips.map(clip => ({ ...clip })), captions: work.captions.map(caption => ({ ...caption })) });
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
  if (picked && !work.clips.some(clip => clip.id === picked.clip) && !work.captions.some(caption => caption.id === picked.caption)) picked = null;
  touched();
  notices();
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
async function keep(file) {
  const used = file.sources, fresh = used.filter(source => !file.stored.has(source.id));
  try {
    if (used.reduce((sum, source) => sum + source.blob.size, 0) > 1e9) throw new Error("Too big to keep.");
    await library.keep({ key: file.key, account, title: file.title, stamp: Date.now(), driveId: file.driveId, sources: used.map(({ id, name }) => ({ id, name })),
      clips: file.clips.map(clip => ({ ...clip, source: clip.source.id })), captions: file.captions }, fresh.map(({ id, blob }) => ({ id, blob })));
    fresh.forEach(source => file.stored.add(source.id));
    file.kept = true;
    if (file.recording) { await library.dropParts(file.recording); file.recording = null; }
  } catch (error) { console.warn(error); file.kept = false; }
}
async function resume(draft) {
  await run("Opening “" + draft.title + "”…", async () => {
    const sources = [];
    try {
      for (const { id, name } of draft.sources) {
        const found = await library.content(id);
        if (!found) { await library.drop(draft.key); throw new Error("That unfinished video is no longer in this browser."); }
        sources.push(await engine.open(found.blob, name, id));
      }
    } catch (error) { sources.forEach(engine.close); throw error; }
    show({ key: draft.key, title: draft.title, driveId: draft.driveId, sources, edits: 1, stored: new Set(sources.map(source => source.id)), captions: draft.captions,
      clips: draft.clips.map(clip => ({ ...clip, source: sources.find(source => source.id === clip.source) })) });
  });
}
addEventListener("beforeunload", event => { if (recording || (work && work.edits > work.saved && !work.kept)) event.preventDefault(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  player.pause();
  if (work && work.edits > work.saved && !making) { clearTimeout(timer); keep(work); }
});

// ---- Playing ----

const player = createPlayer([byId("video-a"), byId("video-b")], {
  moved: showTime,
  stopped(paused) {
    byId("play").replaceChildren(icon(paused ? looks.play : looks.pause));
    byId("play").ariaLabel = paused ? "Play" : "Pause";
  },
  failed(source) { say("“" + source.name + "” can be saved, but this browser couldn’t show it here.", true); }
});
byId("play").append(icon(looks.play));
byId("play").onclick = () => player.playing ? player.pause() : player.play();
function showTime(time) {
  if (!work) return;
  const all = total(work.clips);
  byId("clock").textContent = clock(time) + " / " + clock(all);
  const ruler = byId("ruler");
  ruler.ariaValueNow = time.toFixed(1);
  ruler.ariaValueMax = all.toFixed(1);
  ruler.ariaValueText = clock(time);
  const x = time * scale;
  byId("needle").style.transform = "translateX(" + (PAD + x) + "px)";
  if (player.playing && (x < timeline.scrollLeft || x > timeline.scrollLeft + timeline.clientWidth - 60)) timeline.scrollLeft = x - 40;
  drawWords(time);
}
let drawn = "";
function drawWords(time = player.time) {
  // At the very end, show what the last frame shows.
  const now = Math.min(time, total(work.clips) - .01), list = shown(work.clips, work.captions).filter(({ start, end }) => start <= now + .001 && end > now + .001).map(({ caption }) => caption);
  const box = byId("screen").getBoundingClientRect(), sharp = Math.min(3, devicePixelRatio || 1), width = Math.round(box.width * sharp), height = Math.round(box.height * sharp);
  const key = JSON.stringify([width, height, list]);
  if (key === drawn || !width) return;
  drawn = key;
  Object.assign(words, { width, height });
  draw(words.getContext("2d"), width, height, list);
}
new ResizeObserver(() => { if (work) { layOut(); showTime(player.time); } }).observe(byId("stage"));

// ---- The timeline ----

// A thumbnail strip drawn behind the clips, only where it can be seen, so that long videos stay quick.
const PAD = 14, RULER = 22, FILM = 58;
let scale = 1, zoom = 1, picked = null, ghost = null;
const mostZoom = () => Math.max(1, 200 / ((timeline.clientWidth - PAD * 2) / total(work.clips)));
function layOut() {
  if (!timeline.clientWidth) return;
  zoom = Math.min(zoom, mostZoom());
  scale = (timeline.clientWidth - PAD * 2) / total(work.clips) * zoom;
  strip.style.width = Math.floor(total(work.clips) * scale + PAD * 2) + "px";
  const spots = place(work.clips), clips = byId("clips"), bars = byId("bars");
  clips.replaceChildren(...spots.map(({ clip, from }, at) => {
    const chosen = picked?.clip === clip.id, node = make("div", { className: "clip" + (chosen ? " picked" : "") });
    node.style.left = PAD + from * scale + "px";
    node.style.width = Math.max(3, lengthOf(clip) * scale - 2) + "px";
    const face = button("", () => {}, { className: "clip-face", ariaLabel: "Clip " + (at + 1) + " of " + spots.length + ", " + clock(lengthOf(clip)) + (clip.muted ? ", muted" : ""), ariaPressed: String(chosen) });
    face.onclick = event => {
      picked = { clip: clip.id };
      if (event.detail) player.seek((event.clientX - strip.getBoundingClientRect().left - PAD) / scale);
      refreshPicks();
      if (!event.detail) byId("clips").children[at].firstElementChild.focus();
    };
    if (clip.muted && clip.source.audio) face.append(make("span", { className: "tag", textContent: "Muted" }));
    node.append(face);
    if (chosen) for (const side of ["start", "end"]) node.append(trimmer(node, clip, from, side));
    return node;
  }));
  // Captions that overlap go on rows of their own.
  const rows = [];
  bars.replaceChildren(...shown(work.clips, work.captions).map(({ caption, start, end }) => {
    let row = rows.findIndex(until => until <= start + .001);
    if (row < 0) row = rows.length < 3 ? rows.length : 2;
    rows[row] = end;
    const chosen = picked?.caption === caption.id;
    const node = button(caption.text.trim() || "Caption", () => pickCaption(caption, start), { className: "bar" + (chosen ? " picked" : ""), ariaLabel: "Caption at " + clock(start) + ": " + (caption.text.trim() || "empty"), ariaPressed: String(chosen) });
    node.style.left = PAD + start * scale + "px";
    node.style.width = Math.max(4, (end - start) * scale - 2) + "px";
    node.style.top = row * 26 + "px";
    node.onpointerdown = event => dragCaption(event, node, caption, start, end);
    if (chosen) node.append(make("i", { className: "grip start" }), make("i", { className: "grip end" }));
    return node;
  }));
  bars.style.height = Math.max(1, rows.length) * 26 + "px";
  drawFilm();
}
const steps = [.1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
function drawFilm() {
  if (!work) return;
  const width = timeline.clientWidth, height = RULER + FILM, sharp = Math.min(2, devicePixelRatio || 1), left = timeline.scrollLeft - PAD, context = film.getContext("2d");
  if (film.width !== Math.round(width * sharp)) Object.assign(film, { width: Math.round(width * sharp), height: height * sharp });
  film.style.width = width + "px";
  context.setTransform(sharp, 0, 0, sharp, 0, 0);
  context.clearRect(0, 0, width, height);
  const style = getComputedStyle(film), gap = steps.find(value => value * scale >= 64) || 7200;
  context.font = "11px system-ui, sans-serif";
  context.fillStyle = context.strokeStyle = style.color;
  for (let time = Math.max(0, Math.floor(left / scale / gap)) * gap; time <= total(work.clips) + .001 && time * scale - left < width; time += gap) {
    const x = Math.round(time * scale - left) + .5;
    context.fillRect(x, RULER - 6, 1, 5);
    if (x < width - 34) context.fillText(clock(time, gap < 1), x + 4, RULER - 7);
  }
  for (const { clip, from } of place(work.clips)) {
    const start = ghost?.id === clip.id ? ghost.start : clip.start, end = ghost?.id === clip.id ? ghost.end : clip.end;
    const x = (from + (ghost?.side === "start" && ghost.id === clip.id ? start - clip.start : 0)) * scale - left, wide = Math.max(1, (end - start) * scale - 2);
    if (x > width || x + wide < 0) continue;
    context.save();
    context.beginPath();
    context.roundRect(x, RULER, wide, FILM, 7);
    context.clip();
    context.fillStyle = "#26352f";
    context.fillRect(x, RULER, wide, FILM);
    const { thumbs } = clip.source;
    if (thumbs.length) {
      const tile = thumbs[0].canvas.width / thumbs[0].canvas.height * FILM;
      for (let at = Math.max(0, Math.floor(-x / tile)); at * tile < wide && x + at * tile < width; at++) {
        const time = start + (at + .5) * tile / scale;
        const near = thumbs.reduce((best, thumb) => Math.abs(thumb.at - time) < Math.abs(best.at - time) ? thumb : best);
        context.drawImage(near.canvas, x + at * tile, RULER, tile + .5, FILM);
      }
    }
    context.restore();
  }
}
let filmFrame;
function drawFilmSoon() { cancelAnimationFrame(filmFrame); filmFrame = requestAnimationFrame(drawFilm); }
timeline.addEventListener("scroll", drawFilmSoon);

function drag(event, move, done) {
  const node = event.currentTarget, from = event.clientX, origin = timeline.scrollLeft;
  let far = false;
  if (event.button) return;
  node.setPointerCapture(event.pointerId);
  const moving = next => { const x = next.clientX - from + timeline.scrollLeft - origin; if (Math.abs(x) > 3) far = true; if (far) move(x); };
  const finish = next => { for (const type of ["pointermove", "pointerup", "pointercancel"]) node.removeEventListener(type, { pointermove: moving }[type] || finish); done(far && next.type === "pointerup"); };
  node.addEventListener("pointermove", moving);
  node.addEventListener("pointerup", finish);
  node.addEventListener("pointercancel", finish);
}
const least = .1;
const trimmed = (clip, side, time) => side === "start" ? { start: Math.min(clip.end - least, Math.max(0, time)) } : { end: Math.max(clip.start + least, Math.min(clip.source.duration, time)) };
function trim(clip, side, time) {
  change(() => Object.assign(clip, trimmed(clip, side, time)));
  const { from, to } = place(work.clips).find(spot => spot.clip === clip);
  refresh(side === "start" ? from : to - .04);
  byId("announce").textContent = "The clip is now " + clock(lengthOf(clip)) + " long.";
}
function trimmer(node, clip, from, side) {
  const handle = button("", null, { className: "handle " + side, ariaLabel: side === "start" ? "Trim the start" : "Trim the end", title: side === "start" ? "Drag to trim the start" : "Drag to trim the end" });
  handle.onpointerdown = event => {
    event.preventDefault();
    player.pause();
    drag(event, x => {
      ghost = { id: clip.id, side, start: clip.start, end: clip.end, ...trimmed(clip, side, clip[side] + x / scale) };
      node.style.left = PAD + (from + (side === "start" ? ghost.start - clip.start : 0)) * scale + "px";
      node.style.width = Math.max(3, (ghost.end - ghost.start) * scale - 2) + "px";
      node.classList.add("moving");
      player.peek(clip.source, side === "start" ? ghost.start : Math.max(ghost.start, ghost.end - .04));
      byId("clock").textContent = clock(ghost.end - ghost.start) + " long";
      drawFilmSoon();
    }, good => {
      const value = ghost?.[side];
      ghost = null;
      if (good && value !== undefined) trim(clip, side, value); else refresh();
    });
  };
  handle.onkeydown = event => {
    const way = { ArrowLeft: -.1, ArrowRight: .1 }[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    trim(clip, side, clip[side] + way);
    byId("clips").querySelector(".picked .handle." + side)?.focus();
  };
  return handle;
}
function dragCaption(event, node, caption, start, end) {
  if (event.pointerType === "touch" && picked?.caption !== caption.id) return;
  const box = node.getBoundingClientRect(), chosen = picked?.caption === caption.id, near = event.pointerType === "touch" ? 18 : 9;
  const side = chosen && box.width > near * 3 ? event.clientX - box.left < near ? "start" : box.right - event.clientX < near ? "end" : "" : "", last = total(work.clips);
  let times = [start, end];
  drag(event, x => {
    const by = x / scale;
    times = side === "start" ? [Math.min(end - least, Math.max(0, start + by)), end] : side === "end" ? [start, Math.min(last, Math.max(start + least, end + by))]
      : [start, end].map(time => time + Math.min(last - end, Math.max(-start, by)));
    node.style.left = PAD + times[0] * scale + "px";
    node.style.width = Math.max(4, (times[1] - times[0]) * scale - 2) + "px";
    node.classList.add("moving");
  }, good => {
    if (!good) return;
    // The click that follows a drag would choose the old time.
    node.onclick = null;
    change(() => setTimes(work.clips, caption, ...times));
    picked = { caption: caption.id };
    refresh(side === "end" ? Math.max(times[0], times[1] - .05) : times[0]);
  });
}

const ruler = byId("ruler");
ruler.onpointerdown = event => {
  const seek = next => player.seek((next.clientX - strip.getBoundingClientRect().left - PAD) / scale);
  if (event.button) return;
  player.pause();
  ruler.setPointerCapture(event.pointerId);
  seek(event);
  ruler.onpointermove = seek;
  ruler.onpointerup = ruler.onpointercancel = () => { ruler.onpointermove = null; };
};
function nudge(event) {
  const all = total(work.clips), to = { ArrowLeft: player.time - (event.shiftKey ? 1 : .1), ArrowRight: player.time + (event.shiftKey ? 1 : .1), Home: 0, End: all }[event.key];
  if (to === undefined) return false;
  event.preventDefault();
  player.pause();
  player.seek(to);
  const x = player.time * scale;
  if (x < timeline.scrollLeft || x > timeline.scrollLeft + timeline.clientWidth - 40) timeline.scrollLeft = x - timeline.clientWidth / 2;
  return true;
}
function zoomTo(next) {
  const middle = player.time * scale - timeline.scrollLeft;
  zoom = Math.min(mostZoom(), Math.max(1, next));
  layOut();
  timeline.scrollLeft = player.time * scale - middle;
  drawFilm();
  showTime(player.time);
  showTools();
}

// ---- Tools ----

// The chosen clip, or the one being shown.
const current = () => work.clips.find(clip => clip.id === picked?.clip) || locate(work.clips, player.time).clip;
// The clip being shown and the moment in it. Where two clips meet, the chosen one counts.
function here() {
  const spots = place(work.clips).filter(({ from, to }) => player.time >= from - .001 && player.time <= to + .001);
  const { clip, from } = spots.find(({ clip }) => clip.id === picked?.clip) || spots.at(-1) || place(work.clips).at(-1);
  return { clip, at: clip.start + player.time - from };
}
function trimHere(side) {
  const { clip, at } = here();
  picked = { clip: clip.id };
  trim(clip, side, at);
}
function move(by) {
  const clip = current(), at = work.clips.indexOf(clip);
  change(() => { work.clips.splice(at, 1); work.clips.splice(at + by, 0, clip); });
  picked = { clip: clip.id };
  notices();
  refresh(place(work.clips)[at + by].from);
}
const tools = {
  split: ["Split", "M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4", "Cut the video in two here (S)", () => {
    const time = player.time, id = uid(), before = snapshot();
    if (!split(before.clips, before.captions, time, id)) return say("Move away from the edge of the clip to split it.");
    change(() => Object.assign(work, before));
    picked = { clip: id };
    refresh(time);
  }],
  start: ["Start here", "M5 4v16M9 12h11M14 7l-5 5 5 5", "Remove everything in this clip before this moment", () => trimHere("start")],
  end: ["End here", "M19 4v16M15 12H4M10 7l5 5-5 5", "Remove everything in this clip after this moment", () => trimHere("end")],
  mute: ["Mute", "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6", "Turn off this clip’s sound", () => { const clip = current(); change(() => { clip.muted = !clip.muted; }); refresh(); }],
  earlier: ["Earlier", "M19 12H5M11 6l-6 6 6 6", "Move this clip before the one on its left", () => move(-1)],
  later: ["Later", "M5 12h14M13 6l6 6-6 6", "Move this clip after the one on its right", () => move(1)],
  remove: ["Remove", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", "Remove this clip (Delete)", () => {
    const clip = current(), from = place(work.clips).find(spot => spot.clip === clip).from;
    change(() => { work.clips = work.clips.filter(other => other !== clip); work.captions = work.captions.filter(caption => caption.clip !== clip.id); });
    picked = null;
    notices();
    refresh(from);
  }],
  add: ["Add video", "M12 5v14M5 12h14", "Add another video at the end", () => byId("chooser").click()]
};
for (const [name, [text, look, about, act]] of Object.entries(tools)) {
  const node = make("button", { type: "button", title: about, onclick: () => { if (name !== "mute" && name !== "add" && player.playing) player.pause(); act(); } }, icon(look), make("span", { textContent: text, className: ["earlier", "later"].includes(name) ? "spoken" : "" }));
  node.dataset.tool = name;
  byId("tools").append(node);
}
byId("tools").append(make("span", { className: "gap" }), make("span", { className: "views", role: "group", ariaLabel: "Timeline zoom" },
  button("−", () => zoomTo(zoom / 1.8), { id: "zoom-out", ariaLabel: "Zoom the timeline out" }), button("+", () => zoomTo(zoom * 1.8), { id: "zoom-in", ariaLabel: "Zoom the timeline in" })));
function showTools() {
  const clip = current(), at = work.clips.indexOf(clip), only = work.clips.length === 1, off = { earlier: !at, later: at === work.clips.length - 1, remove: only, mute: !clip.source.audio };
  const spot = here(), before = spot.at - spot.clip.start, after = spot.clip.end - spot.at;
  off.start = before < .05 || after < least;
  off.end = after < .05 || before < least;
  for (const node of byId("tools").querySelectorAll("[data-tool]")) {
    node.disabled = Boolean(off[node.dataset.tool]);
    if (["earlier", "later"].includes(node.dataset.tool)) node.hidden = only;
    if (node.dataset.tool === "mute") { node.lastChild.textContent = clip.muted ? "Unmute" : "Mute"; node.ariaPressed = String(Boolean(clip.muted)); }
  }
  byId("zoom-out").disabled = zoom <= 1.001;
  byId("zoom-in").disabled = zoom >= mostZoom() - .001;
}
// Start here and End here depend on the moment, which changes many times a second while playing.
for (const type of ["pointerup", "keyup"]) document.addEventListener(type, () => work && requestAnimationFrame(() => work && showTools()));
setInterval(() => { if (work && player.playing) showTools(); }, 400);

function refresh(time = player.time) {
  const { width, height } = work.clips[0].source;
  byId("screen").style.setProperty("--shape", width / height);
  layOut();
  player.use(work.clips, Math.min(time, total(work.clips)));
  drawn = "";
  drawWords();
  showCaptions();
  showTools();
  showUndo();
}
function refreshPicks() { layOut(); showCaptions(); showTools(); }

// ---- Captions ----

const looksOf = { size: ["Size", { small: "Small", medium: "Medium", large: "Large" }], place: ["Place", { top: "Top", middle: "Middle", bottom: "Bottom" }],
  look: ["Style", { box: "White on a dark box", outline: "White with an outline", yellow: "Yellow with an outline" }] };
let last = null;
function pickCaption(caption, time) {
  player.pause();
  picked = { caption: caption.id };
  if (time !== undefined) player.seek(time);
  refreshPicks();
  byId("captions").querySelector(".picked")?.scrollIntoView({ block: "nearest" });
}
byId("add-caption").onclick = () => {
  player.pause();
  const all = total(work.clips), start = Math.min(player.time, Math.max(0, all - 1)), others = shown(work.clips, work.captions);
  const next = others.find(other => other.start > start + .3)?.start ?? all;
  const like = work.captions.find(caption => caption.id === last) || work.captions.at(-1) || { size: "medium", place: "bottom", look: cmLayout.setting("look") };
  const caption = { id: uid(), text: "", size: like.size, place: like.place, look: like.look };
  change(() => { setTimes(work.clips, caption, start, Math.min(start + 3, next)); work.captions.push(caption); });
  picked = { caption: caption.id };
  last = caption.id;
  refresh(start);
  byId("captions").querySelector(".picked textarea").focus();
};
function showCaptions() {
  const list = byId("captions"), spots = shown(work.clips, work.captions), hidden = work.captions.filter(caption => !spots.some(spot => spot.caption === caption));
  byId("no-captions").hidden = work.captions.length > 0;
  byId("save-captions").hidden = !spots.some(({ caption }) => caption.text.trim());
  // Keep the typing place when the list is drawn again.
  const active = list.contains(document.activeElement) ? document.activeElement : null, focus = active && [active.closest("li")?.dataset.id, active.dataset.part, active.selectionStart];
  list.replaceChildren(...[...spots, ...hidden.map(caption => ({ caption }))].map(({ caption, start, end }) => captionRow(caption, start, end)));
  if (focus?.[1]) {
    const node = list.querySelector('[data-id="' + focus[0] + '"] [data-part="' + focus[1] + '"]');
    node?.focus({ preventScroll: true });
    if (node?.setSelectionRange && focus[2] !== null) node.setSelectionRange(focus[2], focus[2]);
  }
}
const part = (node, name) => { node.dataset.part = name; return node; };
function captionRow(caption, start, end) {
  const chosen = picked?.caption === caption.id, row = make("li", { className: chosen ? "picked" : "" }), out = start === undefined;
  row.dataset.id = caption.id;
  const remove = part(button("×", () => { change(() => { work.captions = work.captions.filter(other => other !== caption); }); if (chosen) picked = null; refresh(); }, { className: "small", ariaLabel: "Remove this caption", title: "Remove" }), "remove");
  if (!chosen) {
    row.append(part(button("", () => pickCaption(caption, start), { className: "caption-line" }), "line"), remove);
    row.firstChild.append(make("small", { textContent: out ? "Cut out" : clock(start) + " to " + clock(end) }), make("span", { textContent: caption.text.trim() || "Empty caption" }));
    return row;
  }
  last = caption.id;
  const text = part(make("textarea", { value: caption.text, rows: 2, maxLength: 500, placeholder: "Type the caption", ariaLabel: "Caption text" }), "text");
  let typing = false;
  text.oninput = () => {
    // One undo step for each time the box is typed in.
    if (typing) { caption.text = text.value; touched(); } else change(() => { caption.text = text.value; });
    typing = true;
    const bar = byId("bars").querySelector(".picked");
    if (bar) bar.firstChild.data = text.value.trim() || "Caption";
    byId("save-captions").hidden = !work.captions.some(other => other.text.trim());
    drawWords();
  };
  text.onblur = () => { typing = false; };
  row.append(text);
  if (out) row.append(make("p", { textContent: "The part of the video with this caption was cut out, so it doesn’t show." }));
  else {
    const time = (name, value, save) => {
      const field = part(make("input", { value: clock(value), inputMode: "text", autocomplete: "off", ariaLabel: name + " time" }), name);
      field.onchange = () => { const typed = readClock(field.value); if (typed === null) { field.value = clock(value); return say("Type a time such as 1:05 or 0:07.5."); } save(typed); };
      return make("div", { className: "time" }, make("label", {}, name, field), part(button("Now", () => save(player.time), { className: "small", ariaLabel: name + " at the moment shown", title: "Use the moment shown" }), name + "-now"));
    };
    const set = (from, to) => { change(() => setTimes(work.clips, caption, from, to)); refresh(); };
    row.append(make("div", { className: "times" }, time("Start", start, value => set(value, value < end ? end : value + end - start)), time("End", end, value => value <= start ? say("A caption has to end after it starts.") : set(start, value))));
  }
  row.append(make("div", { className: "options" }, ...Object.entries(looksOf).map(([name, [label, choices]]) => {
    const select = part(make("select", {}, ...Object.entries(choices).map(([value, text]) => make("option", { value, textContent: text }))), name);
    select.value = caption[name];
    select.onchange = () => { change(() => { caption[name] = select.value; }); refresh(); };
    return make("label", {}, label, select);
  })));
  const others = work.captions.filter(other => other !== caption && Object.keys(looksOf).some(name => other[name] !== caption[name]));
  row.append(make("div", { className: "row-end" }, ...others.length ? [part(button("Use this look for all", () => { change(() => { for (const other of work.captions) for (const name of Object.keys(looksOf)) other[name] = caption[name]; }); refresh(); }, { className: "small" }), "all")] : [], remove));
  remove.textContent = "Remove";
  return row;
}

// ---- Saving ----

const safe = name => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Video";
function send(blob, name) {
  const url = URL.createObjectURL(blob), link = make("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 600000);
}
const closeSave = () => { byId("save").open = false; };
const size = byId("size");
byId("save").ontoggle = () => {
  if (!byId("save").open || !work) return;
  player.pause();
  const first = work.clips[0].source, least = Math.min(first.width, first.height), before = work.size || cmLayout.setting("size");
  const choices = ["same", 2160, 1440, 1080, 720, 480].filter(choice => choice === "same" || choice < least);
  const wide = choice => { const { width, height } = engine.sizeFor(first, choice); return width + " × " + height; };
  size.replaceChildren(...choices.map(choice => make("option", { value: choice, textContent: (choice === "same" ? "Original" : choice + "p") + " (" + wide(choice) + ")" })));
  size.value = choices.some(choice => String(choice) === before) ? before : "same";
  showEstimate();
};
size.onchange = () => { work.size = size.value; showEstimate(); };
function showEstimate() {
  byId("save-note").textContent = "About " + library.megabytes(engine.estimate(engine.sizeFor(work.clips[0].source, size.value), total(work.clips))) + " at most. Your original stays as it is.";
}

const makingDialog = byId("making-dialog");
let making = null;
function progress(share, text) {
  byId("making-bar").value = share;
  if (byId("making-note").textContent !== text) byId("making-note").textContent = text;
}
byId("making-cancel").onclick = () => making?.abort();
makingDialog.oncancel = event => { event.preventDefault(); making?.abort(); };
// Makes the video, unless the same one was just made, then hands it on.
async function finished(use) {
  const mine = work, edits = work.edits, choice = size.value, key = edits + choice;
  player.pause();
  clearTimeout(timer);
  making = new AbortController();
  const { signal } = making;
  let awake;
  byId("making-heading").textContent = "Making your video";
  progress(0, "Starting…");
  makingDialog.showModal();
  try {
    awake = await navigator.wakeLock?.request("screen").catch(() => null);
    const began = Date.now();
    if (mine.done?.key !== key) {
      const made = await engine.make(mine.clips, mine.captions, engine.sizeFor(mine.clips[0].source, choice), share => {
        const left = (Date.now() - began) / share * (1 - share) / 1000, soon = left < 60 ? "Less than a minute left" : "About " + Math.ceil(left / 60) + " minutes left";
        progress(share, Math.floor(share * 100) + "%" + (Date.now() - began > 3000 ? ". " + soon + ". Keep this tab open." : ""));
      }, signal);
      mine.done = { key, ...made };
    }
    const { blob, kind } = mine.done, result = await use(blob, safe(mine.title) + "." + kind, signal);
    window.cmConfetti?.rain();
    // Changes made since are still unsaved.
    mine.saved = edits;
    if (kind === "webm") return [...[result].flat(), " This browser makes WebM videos. For an MP4, use Chrome, Edge or Safari."];
    return result;
  } catch (error) { if (signal.aborted) throw new engine.Cancelled(); throw error; }
  finally { making = null; awake?.release(); makingDialog.close(); if (mine.edits > mine.saved) keepSoon(); }
}
byId("download").onclick = () => { closeSave(); run("", () => finished((blob, name) => { send(blob, name); return "Downloaded “" + name + "”."; })); };
const driveLink = (id, text) => make("a", { href: "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/view", target: "_blank", rel: "noopener", textContent: text });
byId("save-drive").onclick = () => {
  closeSave();
  run("Connecting to Google Drive…", async () => {
    // Asked for first, because browsers only allow Google's window right after a click.
    if (!await connection.resume()) await connection.connect();
    return finished(async (blob, name, signal) => {
      byId("making-heading").textContent = "Saving to Google Drive";
      progress(0, "Sending " + library.megabytes(blob.size) + "…");
      const mine = work, saved = await library.save(mine.driveId, name, blob, share => progress(share, Math.floor(share * 100) + "% sent. Keep this tab open."), signal);
      mine.driveId = saved.id;
      return ["Saved “" + saved.name + "” to Google Drive. ", driveLink(saved.id, "Open it there"), "."];
    });
  });
};
byId("save-captions").onclick = () => {
  closeSave();
  const name = safe(work.title) + ".srt";
  send(new Blob([subtitles(shown(work.clips, work.captions).filter(({ caption }) => caption.text.trim()))], { type: "application/x-subrip" }), name);
  say("Downloaded “" + name + "”. Sites such as YouTube can add captions from it.");
};
title.oninput = () => { work.title = title.value.trim() || "Video"; document.title = work.title + " | Video"; touched(); };
title.onblur = () => { if (work) title.value = work.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { closeSave(); byId("save").firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("input, textarea, select");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "s") { event.preventDefault(); byId("save").open = true; byId("download").focus(); return; }
    // Boxes being typed in have their own undo.
    if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
    return;
  }
  if (typing || event.altKey || event.target.closest?.("#save, .site-header")) return;
  if (event.key === " " && !event.target.closest?.("button, summary, a")) { event.preventDefault(); byId("play").click(); }
  else if (letter === "s") byId("tools").querySelector('[data-tool="split"]').click();
  else if (event.key === "Delete" || event.key === "Backspace") {
    if (picked?.caption) byId("captions").querySelector('.picked [data-part="remove"]')?.click();
    else if (picked?.clip) byId("tools").querySelector('[data-tool="remove"]').click();
  } else nudge(event);
});

// ---- Recording the screen ----

const recordDialog = byId("record-dialog"), recordingDialog = byId("recording-dialog");
let recording = null;
recordDialog.querySelector("[data-close]").onclick = () => recordDialog.close("");
recordDialog.querySelector("form").onsubmit = event => {
  event.preventDefault();
  recordDialog.close();
  const choice = { microphone: byId("record-microphone").checked, computer: byId("record-computer").checked };
  run("Choose what to record in your browser’s window.", async () => {
    recording = await recorder.start(choice, account, recorded);
    byId("recording-note").textContent = (recording.quiet ? "The computer’s sound isn’t being recorded, because sharing sound wasn’t turned on or this browser can’t do it. " : "") + "Go to what you want to show. Come back here when you’re done, and keep this tab open.";
    tickRecording();
    recordingDialog.showModal();
  });
};
let ticking;
function tickRecording() {
  clearTimeout(ticking);
  if (!recording) return;
  const time = clock(recording.elapsed(), false);
  byId("recording-clock").textContent = time;
  byId("recording-state").textContent = recording.paused ? "Paused" : "Recording";
  byId("recording-pause").textContent = recording.paused ? "Resume" : "Pause";
  recordingDialog.toggleAttribute("data-paused", recording.paused);
  document.title = (recording.paused ? "Paused " : "● ") + time + " | Video";
  ticking = setTimeout(tickRecording, 250);
}
byId("recording-pause").onclick = () => { recording.pause(); tickRecording(); };
byId("recording-stop").onclick = () => recording.stop();
recordingDialog.oncancel = event => event.preventDefault();
async function recorded({ id, file, problem }) {
  recording = null;
  recordingDialog.close();
  document.title = "Video | CM Apps";
  if (!file) return say(problem ? "The recording stopped: " + problem.message : "Nothing was recorded.", true);
  await openRecording(id, file);
}
async function openRecording(id, file) {
  await start([file], { edits: 1, recording: id });
  if (work) return;
  // Better an unedited recording than none.
  send(file, file.name);
  say("The recording couldn’t be opened here, so it was downloaded as it is.", true);
}

// ---- The start page ----

const starts = [
  ["Open a video", "Trim it, cut parts out, add captions or join several", "M3 6h13v12H3zM16 10l5-3v10l-5-3", () => byId("chooser").click()],
  ["Record your screen", "Show how something works, with your voice", "M3 4h18v12H3zM8 20h8M12 16v4M12 8v4M10 10h4", () => { recordDialog.returnValue = ""; recordDialog.showModal(); }],
  ["Open from Google Drive", "Choose a video you keep there", "M4 7h6l2 3h8v9H4z", () => fromDrive()]
];
for (const [name, about, look, open] of starts) {
  if (name === "Record your screen" && !recorder.possible()) { byId("phone-note").hidden = false; continue; }
  byId("starts").append(make("button", { type: "button", onclick: open }, icon(look, "start-icon"), make("strong", { textContent: name }), make("small", { textContent: about })));
}

const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
async function showHome() {
  byId("home").hidden = false;
  const [unfinished, cutOff] = await Promise.all([library.unfinished(account).catch(() => []), library.cutOff(account).catch(() => [])]);
  const list = () => {
    if (work) return;
    const row = (name, about, open, ...more) => make("li", {}, make("button", { type: "button", className: "file", onclick: open }, make("strong", { textContent: name }), make("small", { textContent: about })), ...more);
    const until = stamp => "Kept in this browser until " + day(stamp + 7 * 86400000);
    byId("files").replaceChildren(
      ...cutOff.map(({ recording, stamp }) => row("Screen recording that was cut off", until(stamp), () => recover(recording),
        button("Discard", async () => { await library.dropParts(recording).catch(() => {}); showHome(); }, { ariaLabel: "Discard the recording that was cut off" }))),
      ...unfinished.map(draft => row(draft.title, "Not finished. " + until(draft.stamp), () => resume(draft),
        button("Discard", async () => { await library.drop(draft.key).catch(() => {}); showHome(); }, { ariaLabel: "Discard " + draft.title }))),
      ...driveFiles.map(file => row(bare(file.name), "In Google Drive, " + day(file.modifiedTime), () => openDrive(file.id), make("span", { className: "row-link" }, driveLink(file.id, "View")))));
    byId("saved-videos").hidden = !byId("files").children.length;
  };
  list();
  try {
    if (!await connection.resume()) return;
    driveFiles = await library.list();
    list();
  } catch (error) { console.warn(error); }
}
async function recover(id) {
  const parts = await library.partsOf(id).catch(() => []);
  if (!parts.length) return showHome();
  const type = (parts[0].data.type || "video/webm").split(";")[0];
  await openRecording(id, new File(parts.map(({ data }) => data), "Screen recording" + (type.includes("mp4") ? ".mp4" : ".webm"), { type }));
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
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) { library.clear().catch(() => {}); engine.sweep(true); }
    status.append("Video is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  if (!engine.works()) {
    status.textContent = "This browser can’t edit videos. Use a current version of Chrome, Edge, Safari or Firefox.";
    return;
  }
  engine.sweep();
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
