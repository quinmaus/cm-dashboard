// The start page, opening and saving, playing, the tools and recording. The timeline is in strip.js, the panel beside
// the picture in panels.js, and moving things on the picture in stage.js.
import * as connection from "./google-drive.js";
import * as library from "./library.js";
import * as engine from "./engine.js";
import * as recorder from "./recorder.js";
import { player as createPlayer } from "./player.js";
import { readPeaks } from "./sound.js";
import { compose, frameSize } from "./compose.js";
import { place, total, shown, split, locate, lengthOf, speedOf, follow, setTimes, soundSpan, clock, subtitles, readSubtitles, plainClip } from "./timeline.js";
import { app, byId, uid, make, button, icon } from "./ui.js";
import * as strip from "./strip.js";
import { showPanel, reveal, names, plainLayer, plainSound } from "./panels.js";
import { showBoxes } from "./stage.js";

const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title"), picture = byId("picture");
let account = "", driveFiles = [], work = null, busy = false, player;
const waiting = []; // Sounds sent from Audio studio, until there is a video to add them to.
const looks = { play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14" };

function say(text, bad) {
  const spot = work ? editorStatus : homeStatus;
  spot.replaceChildren(...[text].flat());
  spot.hidden = !text;
  spot.toggleAttribute("data-bad", Boolean(bad));
}
app.say = say;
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
    if (work && waiting.length) addWaiting();
  }
}

// ---- Opening ----

const bare = name => name.replace(/\.[a-z0-9]{2,4}$/i, "").slice(0, 110) || "Video";
const isMedia = file => /^(video|image|audio)\//.test(file.type) || /\.(mp4|m4v|mov|webm|mkv|ts|png|jpe?g|webp|gif|avif|bmp|svg|heic|mp3|m4a|wav|ogg|flac|aac)$/i.test(file.name);
const ofKind = (files, name) => files.find(file => file.name.toLowerCase().endsWith(name));
const clipOf = source => ({ ...plainClip, id: uid(), source, start: 0, end: source.kind === "image" ? 4 : source.duration });
async function load(files) {
  const opened = [];
  try {
    for (const file of files) opened.push(await engine.open(file, file.name, uid()));
    return opened;
  } catch (error) { opened.forEach(engine.close); throw error; }
}
// The same file box is used for everything, so it remembers what it was opened for.
const kinds = { clip: "video/*,image/*,.mkv,.mov,.m4v,.mp4,.webm,.cmvideo", layer: "image/*,video/*,.mkv,.mov,.mp4,.webm", sound: "audio/*,video/*,.mp3,.m4a,.wav,.ogg,.flac", captions: ".srt,.vtt" };
let wanted = "clip";
app.choose = kind => { wanted = kind; Object.assign(byId("chooser"), { accept: kinds[kind], multiple: kind !== "captions" }); byId("chooser").click(); };
byId("chooser").onchange = event => {
  const files = [...event.target.files];
  event.target.value = "";
  if (files.length) take(files, wanted);
};
function take(files, kind = "clip") {
  const project = ofKind(files, ".cmvideo"), words = work && (ofKind(files, ".srt") || ofKind(files, ".vtt"));
  if (project) return work ? say("Close this video first, then open the project file from the start page.", true) : openProject(project);
  if (words) return openCaptions(words);
  const good = files.filter(isMedia);
  if (!good.length) return say("Choose a video, a photo or a sound. Other kinds of files can’t be opened here.", true);
  return work ? add(good, kind) : start(good);
}
async function start(files, more = {}) {
  await run(files.length > 1 ? "Opening " + files.length + " files…" : "Opening “" + files[0].name + "”…", async () => {
    const sources = await load(files), clips = sources.filter(source => source.kind !== "sound").map(clipOf);
    if (!clips.length) { sources.forEach(engine.close); throw new Error("Open a video or a photo first. Then add the sound to it."); }
    show({ key: uid(), title: bare(files[0].name), sources, clips, captions: [], sounds: sources.filter(source => source.kind === "sound").map(source => soundOf(source, 0)), edits: files.length > 1 || clips[0].source.kind === "image" ? 1 : 0, ...more });
  });
  if (work?.edits) keepSoon();
}
const soundOf = (source, at) => ({ ...plainSound, id: uid(), source, at, end: source.duration });
const layerOf = (source, at) => ({ ...plainLayer, id: uid(), kind: "picture", source, at, length: source.kind === "image" ? 5 : source.duration });
async function add(files, kind) {
  const mine = work, at = Math.min(player.time, Math.max(0, total(work.clips) - .1));
  let done;
  await run("Adding…", async () => {
    const sources = await load(files);
    if (work !== mine) return sources.forEach(engine.close);
    // A video without sound can't be music.
    const heard = source => source.kind === "sound" || (kind === "sound" && source.audio), sounds = sources.filter(heard), rest = sources.filter(source => !heard(source)), end = total(work.clips);
    if (kind === "sound" && !sounds.length) { sources.forEach(engine.close); throw new Error("There’s no sound in “" + files[0].name + "”."); }
    work.sources.push(...sources);
    change(() => {
      const items = sounds.map(source => soundOf(source, at));
      work.sounds.push(...items);
      if (items.length) { app.picked = { sound: items[0].id }; app.showTab("sound"); }
      if (kind === "layer" && rest.length) {
        const layers = rest.map(source => layerOf(source, at));
        work.layers.push(...layers);
        app.picked = { layer: layers[0].id };
        app.showTab("layer");
      } else if (rest.length) {
        const clips = rest.map(clipOf);
        work.clips.push(...clips);
        app.picked = { clip: clips[0].id };
        app.showTab("clip");
      }
    });
    watch(sources);
    notices();
    refresh(kind !== "layer" && rest.length ? end : at);
    done = sources;
    return kind !== "clip" || !rest.length ? "" : rest.length === 1 ? "Added at the end." : "Added " + rest.length + " at the end.";
  });
  return done;
}
async function openCaptions(file) {
  const list = readSubtitles(await file.text()), all = total(work.clips), good = list.filter(({ start }) => start < all - .1);
  if (!good.length) return say(list.length ? "These captions start after this video ends." : "No captions were found in “" + file.name + "”.", true);
  change(() => {
    for (const { start, end, text } of good) {
      const caption = { id: uid(), text, size: "medium", place: "bottom", look: cmLayout.setting("look"), font: "plain", motion: "none", color: "", x: .5, y: .5 };
      setTimes(work.clips, caption, start, Math.min(all, end));
      work.captions.push(caption);
    }
  });
  app.showTab("caption");
  refresh();
  say("Added " + good.length + (good.length === 1 ? " caption." : " captions."));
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
  work = app.work = { saved: 0, past: [], future: [], kept: true, stored: new Set(), captions: [], layers: [], sounds: [], frame: { shape: "first", back: "black", color: "#19594a" }, ...next };
  // A clip that is chosen shows the handles that trim it.
  app.picked = { clip: work.clips[0].id };
  app.view = null;
  app.showTab("clip");
  strip.reset();
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | Video";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  notices();
  refresh(0);
  watch(work.sources);
}
// Files are read one at a time for the timeline, pictures before sound, so that playing stays smooth.
let reading = Promise.resolve();
function watch(sources) {
  for (const source of sources) reading = reading.then(() => source.closed || engine.pictures(source, 96, strip.drawFilmSoon));
  for (const source of sources) reading = reading.then(() => source.closed || readPeaks(source, drawSoon));
}
let drawing;
function drawSoon() { clearTimeout(drawing); drawing = setTimeout(() => { if (work && !strip.dragging()) { strip.layOut(); if (!player.playing) player.use(work); } }, 60); }
app.drawSoon = drawSoon;
async function leave() {
  if (!work) return;
  const old = work;
  player.clear();
  making?.abort();
  speaking?.();
  clearTimeout(timer);
  if (old.edits > old.saved) await keep(old);
  else {
    await library.drop(old.key).catch(() => {});
    if (old.recording) await library.dropParts(old.recording).catch(() => {});
  }
  work = app.work = null;
  for (const id of ["clips", "bars", "panel", "notices"]) byId(id).replaceChildren();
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
  say("This isn’t saved, and it’s too big for this browser to keep. Save it or its project file first, or press ← again to close it anyway.", true);
}
function notices() {
  const { sources, clips, frame } = work, list = sources.filter(source => source.silent).map(source => "This browser can’t play the sound in “" + source.name + "”, so it will be silent.");
  const shape = source => source.width / source.height, first = clips[0].source;
  if (frame.shape === "first" && frame.back === "black" && clips.some(({ source, fit }) => fit === "contain" && Math.abs(shape(source) / shape(first) - 1) > .02)) list.push("These clips have different shapes. The finished video takes the shape of the first one, with black bars where another doesn’t fill it. You can change that under Frame.");
  const said = work.dismissed ||= new Set();
  byId("notices").replaceChildren(...list.filter(text => !said.has(text)).map(text => {
    const line = make("p", { className: "notice" }, text);
    line.append(button("×", () => { said.add(text); line.remove(); }, { ariaLabel: "Dismiss" }));
    return line;
  }));
}

// ---- Changes, undo, and the copy kept in this browser ----

const lists = ["clips", "captions", "layers", "sounds"];
const snapshot = () => ({ frame: work.frame, ...Object.fromEntries(lists.map(name => [name, work[name].map(item => ({ ...item }))])) });
let editing = null;
function change(task) {
  const before = snapshot();
  editing = null;
  work.past.push(before);
  if (work.past.length > 200) work.past.shift();
  work.future = [];
  if (!busy) say("");
  const result = task();
  follow(before.clips, work.clips, [...work.layers, ...work.sounds]);
  touched();
  return result;
}
// Dragging a slider or typing makes many small changes, which are undone together.
function edit(name, task) {
  if (editing !== name) { change(task); editing = name; }
  else { task(); touched(); }
}
Object.assign(app, { change, edit, settle() { editing = null; } });
function step(from, to) {
  if (!work[from].length) return;
  player.pause();
  editing = null;
  work[to].push(snapshot());
  Object.assign(work, work[from].pop());
  const { picked } = app, all = { clip: work.clips, caption: work.captions, layer: work.layers, sound: work.sounds };
  if (picked && !Object.entries(picked).some(([kind, id]) => all[kind].some(item => item.id === id))) app.picked = null;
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
// The project as plain values, with each file named by its id.
const plain = file => ({ title: file.title, frame: file.frame, captions: file.captions, ...Object.fromEntries(["clips", "layers", "sounds"].map(name => [name, file[name].map(item => ({ ...item, source: item.source?.id }))])) });
function revive(saved, sources) {
  const find = item => ({ ...item, source: item.source && sources.find(source => source.id === item.source) }), whole = item => item.source;
  const clips = (saved.clips || []).map(clip => ({ ...plainClip, ...find(clip) })).filter(whole);
  if (!clips.length) throw new Error("This project has no clips that can be opened.");
  return { title: String(saved.title || "Video").slice(0, 120), clips, captions: (saved.captions || []).map(caption => ({ font: "plain", motion: "none", color: "", x: .5, y: .5, ...caption })), ...saved.frame ? { frame: saved.frame } : {},
    layers: (saved.layers || []).map(layer => ({ ...plainLayer, ...find(layer) })).filter(layer => layer.source || layer.kind !== "picture"), sounds: (saved.sounds || []).map(sound => ({ ...plainSound, ...find(sound) })).filter(whole) };
}
async function keep(file) {
  const used = file.sources, fresh = used.filter(source => !file.stored.has(source.id));
  try {
    if (fresh.length && fresh.reduce((sum, source) => sum + source.blob.size, 0) > await library.room()) throw new Error("Too big to keep.");
    await library.keep({ ...plain(file), key: file.key, account, stamp: Date.now(), driveId: file.driveId, sources: used.map(({ id, name }) => ({ id, name })) }, fresh.map(({ id, blob }) => ({ id, blob })));
    fresh.forEach(source => file.stored.add(source.id));
    file.kept = true;
    if (file.recording) { await library.dropParts(file.recording); file.recording = null; }
  } catch (error) { console.warn(error); file.kept = false; }
}
async function openAll(files) {
  const sources = [];
  try {
    for (const { id, name, blob } of files) sources.push(await engine.open(blob, name, id));
    return sources;
  } catch (error) { sources.forEach(engine.close); throw error; }
}
async function resume(draft) {
  await run("Opening “" + draft.title + "”…", async () => {
    const files = [];
    for (const { id, name } of draft.sources) {
      const found = await library.content(id);
      if (!found) { await library.drop(draft.key); throw new Error("That unfinished video is no longer in this browser."); }
      files.push({ id, name, blob: found.blob });
    }
    const sources = await openAll(files);
    show({ key: draft.key, driveId: draft.driveId, sources, edits: 1, stored: new Set(sources.map(source => source.id)), ...revive(draft, sources) });
  });
}
async function openProject(file) {
  await run("Opening “" + file.name + "”…", async () => {
    const { project, files } = await library.unpack(file);
    // New ids, so that opening the same file twice makes two separate videos.
    const ids = new Map(files.map(({ id }) => [id, uid()])), renamed = list => (list || []).map(item => ({ ...item, source: item.source && ids.get(item.source) }));
    const sources = await openAll(files.map(file => ({ ...file, id: ids.get(file.id) })));
    try { show({ key: uid(), sources, edits: 1, ...revive({ ...project, clips: renamed(project.clips), layers: renamed(project.layers), sounds: renamed(project.sounds) }, sources) }); }
    catch (error) { sources.forEach(engine.close); throw error; }
  });
  if (work) keepSoon();
}
addEventListener("beforeunload", event => { if (recording || speaking || (work && work.edits > work.saved && !work.kept)) event.preventDefault(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  if (!speaking) player.pause();
  if (work && work.edits > work.saved && !making) { clearTimeout(timer); keep(work); }
});

// ---- Playing, and drawing the picture ----

player = app.player = createPlayer(byId("media"), {
  moved: showTime,
  painted: paint,
  stopped(paused) {
    byId("play").replaceChildren(icon(paused ? looks.play : looks.pause));
    byId("play").ariaLabel = paused ? "Play" : "Pause";
    if (paused) speaking?.();
    paint();
  },
  // Some videos can be read but not played as they are, so a smaller copy is made for showing.
  failed(source) {
    const mine = work;
    say("Getting “" + source.name + "” ready to play here…");
    engine.playable(source).then(() => { if (work !== mine || source.closed) return; source.broken = false; say(""); refresh(); }).catch(error => {
      console.warn(error);
      if (work === mine && !source.closed) say("“" + source.name + "” can be saved, but this browser couldn’t show it here.", true);
    });
  }
});
byId("play").append(icon(looks.play));
byId("play").onclick = () => player.playing ? player.pause() : player.play();
function showTime(time) {
  if (!work || app.view) return;
  const all = total(work.clips), ruler = byId("ruler");
  byId("clock").textContent = clock(time) + " / " + clock(all);
  ruler.ariaValueNow = time.toFixed(1);
  ruler.ariaValueMax = all.toFixed(1);
  ruler.ariaValueText = clock(time);
  strip.showNeedle(time);
}
app.frame = () => frameSize(work);
let painting;
function paint() { painting ||= requestAnimationFrame(() => { painting = 0; draw(); }); }
app.paint = paint;
function draw() {
  if (!work) return;
  const project = app.view || work, box = byId("screen").getBoundingClientRect(), sharp = Math.min(2, devicePixelRatio || 1, 1920 / Math.max(1, box.width)), width = Math.round(box.width * sharp), height = Math.round(box.height * sharp);
  if (!width || !height) return;
  // At the very end, show what the last frame shows.
  const time = Math.max(0, Math.min(player.time, total(project.clips) - .01));
  // While a new frame is on its way the old one stays, so that nothing flashes black.
  const missing = place(project.clips).some(({ clip, from, to }) => time >= from && time < to && clip.source.kind !== "image" && !clip.source.broken && !player.frameOf(clip));
  if (missing && picture.width === width && picture.height === height) return;
  if (picture.width !== width || picture.height !== height) Object.assign(picture, { width, height });
  const boxes = compose(picture.getContext("2d", { alpha: false }), width, height, project, time, player.frameOf);
  showBoxes(app.view ? [] : boxes, width, height);
}
// Shows one clip by itself, while its edge is being dragged.
app.preview = (clip, time) => { app.view = { ...work, clips: [clip], captions: [], layers: [], sounds: [] }; player.use(app.view, time); };
new ResizeObserver(() => { if (work) { strip.layOut(); showTime(player.time); paint(); } }).observe(byId("stage"));

// ---- Tools ----

// The chosen clip, or the one being shown.
const current = app.current = () => work.clips.find(clip => clip.id === app.picked?.clip) || locate(work.clips, player.time).clip;
// The clip being shown and the moment in it. Where two clips meet, the chosen one counts.
function here() {
  const spots = place(work.clips), near = spots.filter(({ from, to }) => player.time >= from - .001 && player.time <= to + .001);
  const { clip, from } = near.find(({ clip }) => clip.id === app.picked?.clip) || near.at(-1) || spots.at(-1);
  return { clip, at: clip.start + (player.time - from) * speedOf(clip) };
}
function trimHere(side) {
  const { clip, at } = here();
  app.picked = { clip: clip.id };
  strip.trim(clip, side, at);
}
app.moveClip = (clip, to) => {
  change(() => { work.clips.splice(work.clips.indexOf(clip), 1); work.clips.splice(to, 0, clip); });
  app.picked = { clip: clip.id };
  notices();
  refresh(place(work.clips)[to].from);
};
const move = by => { const clip = current(); app.moveClip(clip, work.clips.indexOf(clip) + by); };
const holders = { caption: "captions", layer: "layers", sound: "sounds" };
// The chosen text, overlay or sound, if there is one.
const chosen = () => { for (const [kind, list] of Object.entries(holders)) { const item = work[list].find(item => item.id === app.picked?.[kind]); if (item) return { kind, list, item }; } };
app.pick = (kind, item, time) => {
  player.pause();
  app.picked = { [kind]: item.id };
  app.showTab(kind);
  if (time !== undefined) player.seek(time);
  refreshPicks();
  reveal();
};
app.remove = (kind, item) => {
  change(() => { work[holders[kind]] = work[holders[kind]].filter(other => other !== item); });
  if (app.picked?.[kind] === item.id) app.picked = null;
  refresh();
};
app.copy = () => {
  const found = chosen(), id = uid();
  if (!found) {
    const clip = current(), at = work.clips.indexOf(clip);
    change(() => {
      work.clips.splice(at + 1, 0, { ...clip, id });
      work.captions.push(...work.captions.filter(caption => caption.clip === clip.id && caption.at >= clip.start && caption.at < clip.end).map(caption => ({ ...caption, id: uid(), clip: id })));
    });
    app.picked = { clip: id };
    return refresh(place(work.clips)[at + 1].from);
  }
  const { kind, list, item } = found, copy = { ...item, id };
  change(() => {
    // Copies of text and sounds go right after the first one, where there is room.
    if (kind === "sound") copy.at = Math.min(soundSpan(work.clips, item).end, total(work.clips) - .1);
    else if (kind === "caption") { const span = shown(work.clips, [item])[0]; if (span && span.end < total(work.clips) - .3) setTimes(work.clips, copy, span.end, span.end * 2 - span.start); }
    else { copy.x = Math.min(1, item.x + .05); copy.y = Math.min(1, item.y + .05); }
    work[list].push(copy);
  });
  app.picked = { [kind]: id };
  refresh();
};
app.addMark = kind => {
  const at = Math.min(player.time, Math.max(0, total(work.clips) - .1)), layer = { ...plainLayer, id: uid(), kind, at, length: 5, size: kind === "arrow" ? .2 : .3, tall: .25, soft: kind !== "blur" };
  // Something private is hidden from the first frame to the last, unless the person says otherwise.
  if (kind === "blur") Object.assign(layer, { at: 0, length: total(work.clips) });
  change(() => work.layers.push(layer));
  app.picked = { layer: layer.id };
  refresh();
};
app.cornerColor = layer => {
  const frame = player.frameOf(layer);
  if (!frame) return say("Move to a moment where this overlay shows.");
  const canvas = make("canvas", { width: 8, height: 8 }), context = canvas.getContext("2d");
  frame.draw(context, frame.width * .02, frame.height * .02, frame.width * .05, frame.height * .05, 0, 0, 8, 8);
  const data = context.getImageData(0, 0, 8, 8).data, mean = [0, 1, 2].map(side => { let sum = 0; for (let at = side; at < data.length; at += 4) sum += data[at]; return Math.round(sum / 64); });
  change(() => { layer.key = { ...layer.key, color: "#" + mean.map(value => value.toString(16).padStart(2, "0")).join("") }; });
  refresh();
};
app.freeze = () => run("Taking the frame…", async () => {
  player.pause();
  const mine = work, { clip, at } = here(), { source } = clip;
  if (source.kind === "image") throw new Error("This is a photo already. Change how long it shows instead.");
  const blob = await engine.still({ clips: [{ ...plainClip, id: "frame", source, start: Math.min(at, source.duration - .1), end: source.duration }], captions: [], layers: [], sounds: [], frame: mine.frame }, 0, { width: source.width, height: source.height });
  const held = await engine.open(blob, bare(source.name) + " frame.png", uid());
  if (work !== mine) return engine.close(held);
  const time = player.time, id = uid(), photo = { ...clip, id: uid(), source: held, start: 0, end: 2, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, enter: null, motion: "none" };
  work.sources.push(held);
  change(() => {
    split(work.clips, work.captions, time, id);
    const index = work.clips.findIndex(other => other.id === id), spot = place(work.clips).find(spot => spot.clip === clip || spot.clip.id === clip.id);
    // At the very start or end of a clip there is nothing to split.
    work.clips.splice(index >= 0 ? index : work.clips.indexOf(spot.clip) + (time > (spot.from + spot.to) / 2 ? 1 : 0), 0, photo);
  });
  app.picked = { clip: photo.id };
  app.showTab("clip");
  refresh(place(work.clips).find(spot => spot.clip === photo).from);
  return "The frame now holds for two seconds. Drag its edge to change that.";
});
function splitHere() {
  const time = player.time, id = uid(), found = chosen();
  if (found?.kind === "sound") {
    const { item } = found, { start, end } = soundSpan(work.clips, item);
    if (!item.loop && time > start + .1 && time < end - .1) {
      const cut = item.start + time - start;
      change(() => { work.sounds.splice(work.sounds.indexOf(item) + 1, 0, { ...item, id, at: time, start: cut, fadeIn: 0 }); Object.assign(item, { end: cut, fadeOut: 0 }); });
      app.picked = { sound: id };
      return refresh(time);
    }
  }
  const before = snapshot();
  if (!split(before.clips, before.captions, time, id)) return say("Move away from the edge of the clip to split it.");
  change(() => { work.clips = before.clips; work.captions = before.captions; });
  app.picked = { clip: id };
  app.showTab("clip");
  refresh(time);
}
function removePicked() {
  const found = chosen();
  if (found) return app.remove(found.kind, found.item);
  if (work.clips.length === 1) return say("This is the only clip. Add another one first, or close the video with ←.");
  const clip = current(), from = place(work.clips).find(spot => spot.clip === clip).from;
  change(() => { work.clips = work.clips.filter(other => other !== clip); work.captions = work.captions.filter(caption => caption.clip !== clip.id); });
  app.picked = null;
  notices();
  refresh(from);
}
const tools = {
  split: ["Split", "M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4", "Cut in two here (S)", splitHere],
  start: ["Start here", "M5 4v16M9 12h11M14 7l-5 5 5 5", "Remove everything in this clip before this moment (I)", () => trimHere("start")],
  end: ["End here", "M19 4v16M15 12H4M10 7l5 5-5 5", "Remove everything in this clip after this moment (O)", () => trimHere("end")],
  mute: ["Mute", "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6", "Turn off this clip’s sound (M)", () => { const clip = current(); change(() => { clip.muted = !clip.muted; }); refresh(); }],
  earlier: ["Earlier", "M19 12H5M11 6l-6 6 6 6", "Move this clip before the one on its left", () => move(-1)],
  later: ["Later", "M5 12h14M13 6l6 6-6 6", "Move this clip after the one on its right", () => move(1)],
  copy: ["Copy", "M9 9h11v11H9zM15 9V4H4v11h5", "Make a copy of what is chosen (Ctrl+D)", () => app.copy()],
  remove: ["Remove", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", "Remove what is chosen (Delete)", removePicked],
  add: ["Add video or photo", "M12 5v14M5 12h14", "Add more videos or photos at the end", () => app.choose("clip")]
};
const quiet = ["mute", "earlier", "later", "copy", "remove"];
for (const [name, [text, look, about, act]] of Object.entries(tools)) {
  const node = make("button", { type: "button", title: about, onclick: () => { if (name !== "mute" && name !== "add" && player.playing) player.pause(); act(); } }, icon(look), make("span", { textContent: text, className: quiet.includes(name) ? "spoken" : "" }));
  node.dataset.tool = name;
  byId("tools").append(node);
}
byId("tools").append(make("span", { className: "gap" }), make("span", { className: "views", role: "group", ariaLabel: "Timeline zoom" },
  button("−", () => strip.zoomBy(1 / 1.8), { id: "zoom-out", ariaLabel: "Zoom the timeline out" }), button("+", () => strip.zoomBy(1.8), { id: "zoom-in", ariaLabel: "Zoom the timeline in" })),
  button("?", () => byId("keys-dialog").showModal(), { id: "keys", title: "Keyboard shortcuts", ariaLabel: "Keyboard shortcuts" }));
function showTools() {
  const clip = current(), at = work.clips.indexOf(clip), only = work.clips.length === 1, other = Boolean(chosen()), off = { earlier: !at, later: at === work.clips.length - 1, remove: only && !other, mute: !clip.source.audio };
  const spot = here(), speed = speedOf(spot.clip), before = (spot.at - spot.clip.start) / speed, after = (spot.clip.end - spot.at) / speed;
  off.start = before < .05 || after < strip.least;
  off.end = after < .05 || before < strip.least;
  for (const node of byId("tools").querySelectorAll("[data-tool]")) {
    const { tool } = node.dataset;
    node.disabled = Boolean(off[tool]);
    if (["earlier", "later"].includes(tool)) node.hidden = only;
    if (tool === "mute") { node.lastChild.textContent = clip.muted ? "Unmute" : "Mute"; node.ariaPressed = String(Boolean(clip.muted)); }
  }
  byId("zoom-out").disabled = strip.zoomedOut();
  byId("zoom-in").disabled = strip.zoomedIn();
}
app.showTools = showTools;
// Start here and End here depend on the moment, which changes many times a second while playing.
for (const type of ["pointerup", "keyup"]) document.addEventListener(type, () => work && requestAnimationFrame(() => work && showTools()));
setInterval(() => { if (work && player.playing) showTools(); }, 400);

function refresh(time = player.time) {
  if (!work) return;
  const { width, height } = frameSize(work);
  app.view = null;
  byId("screen").style.setProperty("--shape", width / height);
  strip.layOut();
  player.use(work, Math.min(time, total(work.clips)));
  notices();
  showPanel();
  showTools();
  showUndo();
  paint();
}
function refreshPicks(tab) { if (tab) app.showTab(tab); strip.layOut(); showPanel(); showTools(); paint(); }
Object.assign(app, { refresh, refreshPicks });

// ---- Recording a voice over the video ----

let speaking = null;
app.canSpeak = recorder.canFilm();
app.speak = async () => {
  if (speaking) return;
  player.pause();
  const mine = work, at = player.time > total(work.clips) - .5 ? 0 : player.time;
  let voice;
  if (!await run("Allow the microphone to record your voice.", async () => { voice = await recorder.speak(); })) return;
  if (work !== mine) return void voice.stop();
  const bar = byId("speaking"), end = async () => {
    if (speaking !== end) return;
    speaking = null;
    bar.hidden = true;
    player.pause();
    player.quiet = false;
    const file = await voice.stop();
    if (!file || work !== mine) return;
    player.seek(at);
    await add([file], "sound");
    if (work === mine && !work.sounds.some(sound => sound.duck)) say("Your voice was added under Sound. To make music quieter while you talk, choose the music there.");
  };
  speaking = end;
  bar.hidden = false;
  byId("speaking-stop").focus();
  // The video plays without sound, so that the microphone doesn't hear it.
  player.quiet = true;
  player.seek(at);
  player.play();
};
byId("speaking-stop").onclick = () => speaking?.();

// ---- Sounds sent from Audio studio ----

const STUDIO = "https://audio.charlesmaus.com", taken = new Map();
async function addWaiting() {
  const files = waiting.splice(0);
  if (await add(files, "sound")) say(files.length === 1 ? "Added “" + bare(files[0].name) + "” from Audio studio." : "Added the sounds from Audio studio.");
}
function meetStudio() {
  if (new URLSearchParams(location.search).get("from") !== "audio") return;
  if (!window.opener) { history.replaceState(history.state, "", location.pathname); return say("The sound couldn’t be passed on by itself. Download it in Audio studio, then add it here under Sound.", true); }
  const studio = window.opener;
  let tries = 0;
  const ask = () => { if (tries++ > 60) return clearInterval(asking); try { studio.postMessage({ type: "cm-audio-ready" }, STUDIO); } catch {} };
  const asking = setInterval(ask, 1000);
  addEventListener("message", async ({ origin, source, data }) => {
    if (origin !== STUDIO || source !== studio || data?.type !== "cm-audio" || typeof data.id !== "string") return;
    clearInterval(asking);
    const answer = problem => source.postMessage(problem ? { type: "cm-audio-error", id: data.id, message: problem } : { type: "cm-audio-done", id: data.id }, STUDIO);
    if (taken.has(data.id)) return answer(taken.get(data.id));
    const { file } = data, name = (String(data.name || "Sound").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Sound").slice(0, 120);
    const problem = !(file instanceof Blob) || !file.type.startsWith("audio/") ? "That isn’t a sound." : file.size > 1e9 ? "That sound is over 1 GB, which is too big." : "";
    taken.set(data.id, problem);
    history.replaceState(history.state, "", location.pathname);
    answer(problem);
    if (problem) return say(problem, true);
    waiting.push(new File([file], name, { type: file.type }));
    if (work) return busy ? undefined : addWaiting();
    say("“" + name + "” is ready. Open a video or a photo, and it will be added to it.");
  });
  ask();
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
  const first = frameSize(work), least = Math.min(first.width, first.height), before = work.size || cmLayout.setting("size");
  const choices = ["same", 2160, 1440, 1080, 720, 480].filter(choice => choice === "same" || choice < least);
  const wide = choice => { const { width, height } = engine.sizeFor(first, choice); return width + " × " + height; };
  size.replaceChildren(...choices.map(choice => make("option", { value: choice, textContent: (choice === "same" ? "Original" : choice + "p") + " (" + wide(choice) + ")" })));
  size.value = choices.some(choice => String(choice) === before) ? before : "same";
  byId("quality").value = work.quality || "good";
  showEstimate();
};
size.onchange = () => { work.size = size.value; showEstimate(); };
byId("quality").onchange = () => { work.quality = byId("quality").value; showEstimate(); };
function showEstimate() {
  byId("save-note").textContent = "About " + library.megabytes(engine.estimate(engine.sizeFor(frameSize(work), size.value), total(work.clips), byId("quality").value)) + " at most. Your originals stay as they are.";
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
async function finished(use, soundOnly) {
  const mine = work, edits = work.edits, choice = size.value, quality = byId("quality").value, key = [edits, choice, quality, soundOnly].join();
  player.pause();
  clearTimeout(timer);
  making = new AbortController();
  const { signal } = making;
  let awake;
  byId("making-heading").textContent = soundOnly ? "Saving the sound" : "Making your video";
  progress(0, "Starting…");
  makingDialog.showModal();
  try {
    awake = await navigator.wakeLock?.request("screen").catch(() => null);
    const began = Date.now();
    if (mine.done?.key !== key) {
      const report = share => {
        const left = (Date.now() - began) / share * (1 - share) / 1000, soon = left < 60 ? "Less than a minute left" : "About " + Math.ceil(left / 60) + " minutes left";
        progress(share, Math.floor(share * 100) + "%" + (Date.now() - began > 3000 ? ". " + soon + ". Keep this tab open." : ""));
      }, made = await (soundOnly ? engine.makeSound(mine, report, signal) : engine.make(mine, engine.sizeFor(frameSize(mine), choice), quality, report, signal));
      mine.done = { key, ...made };
    }
    const { blob, kind } = mine.done, result = await use(blob, safe(mine.title) + "." + kind, signal);
    window.cmConfetti?.rain();
    // Changes made since are still unsaved, and so is the picture when only the sound was saved.
    if (!soundOnly) mine.saved = edits;
    if (kind === "webm") return [...[result].flat(), " This browser makes WebM videos. For an MP4, use Chrome, Edge or Safari."];
    return result;
  } catch (error) { if (signal.aborted) throw new engine.Cancelled(); throw error; }
  finally { making = null; awake?.release(); makingDialog.close(); if (mine.edits > mine.saved) keepSoon(); }
}
byId("download").onclick = () => { closeSave(); run("", () => finished((blob, name) => { send(blob, name); return "Downloaded “" + name + "”."; })); };
byId("save-sound").onclick = () => { closeSave(); run("", () => finished((blob, name) => { send(blob, name); return "Downloaded “" + name + "”."; }, true)); };
byId("save-picture").onclick = () => {
  closeSave();
  run("Saving the picture…", async () => {
    const name = safe(work.title) + " " + clock(player.time).replaceAll(":", ".") + ".png";
    send(await engine.still(work, Math.max(0, Math.min(player.time, total(work.clips) - .01)), engine.sizeFor(frameSize(work), size.value || "same")), name);
    return "Downloaded “" + name + "”.";
  });
};
byId("save-project").onclick = () => {
  closeSave();
  const name = safe(work.title) + ".cmvideo", used = new Set([...work.clips, ...work.layers, ...work.sounds].map(item => item.source));
  send(library.pack(plain(work), work.sources.filter(source => used.has(source))), name);
  work.saved = work.edits;
  say("Downloaded “" + name + "”. It holds your clips and everything you did. Open it here on any computer to carry on.");
};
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
// Pictures can be pasted onto the video.
addEventListener("paste", event => {
  const files = [...event.clipboardData?.files || []].filter(isMedia);
  if (!files.length || !account || busy || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  take(files, work ? "layer" : "clip");
});
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("input, textarea, select");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "d") { event.preventDefault(); return app.copy(); }
    if (letter === "s") { event.preventDefault(); byId("save").open = true; byId("download").focus(); return; }
    // Boxes being typed in have their own undo.
    if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
    return;
  }
  if (typing || event.altKey || event.target.closest?.("#save, .site-header")) return;
  const press = name => byId("tools").querySelector('[data-tool="' + name + '"]').click(), onButton = event.target.closest?.("button, summary, a");
  const by = { j: -5, l: 5, ",": -1 / 30, ".": 1 / 30 }[letter], keys = { s: "split", i: "start", o: "end", m: "mute" };
  if ((event.key === " " && !onButton) || letter === "k") { event.preventDefault(); byId("play").click(); }
  else if (keys[letter]) press(keys[letter]);
  else if (letter === "t") { event.preventDefault(); app.addText(); }
  else if (letter === "?") byId("keys-dialog").showModal();
  else if (by) { const playing = player.playing && Math.abs(by) > 1; if (!playing) player.pause(); player.seek(player.time + by); strip.keepInView(); }
  else if (event.key === "Delete" || event.key === "Backspace") removePicked();
  else if (event.key === "Escape") { app.picked = null; refreshPicks(); }
  else nudge(event);
});
function nudge(event) {
  const all = total(work.clips), found = chosen(), ways = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  // Shift and the arrows move a chosen overlay on the picture.
  if (found?.kind === "layer" && ways && event.shiftKey) {
    event.preventDefault();
    edit("nudge " + found.item.id, () => { found.item.x = Math.min(1, Math.max(0, found.item.x + ways[0] * .01)); found.item.y = Math.min(1, Math.max(0, found.item.y + ways[1] * .01)); });
    return paint();
  }
  const to = { ArrowLeft: player.time - (event.shiftKey ? 1 : .1), ArrowRight: player.time + (event.shiftKey ? 1 : .1), Home: 0, End: all }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  player.pause();
  player.seek(to);
  strip.keepInView();
}
byId("keys-dialog").querySelector("button").onclick = () => byId("keys-dialog").close();

// ---- Recording the screen and the camera ----

const recordDialog = byId("record-dialog"), recordingDialog = byId("recording-dialog");
let recording = null;
recordDialog.querySelector("[data-close]").onclick = () => recordDialog.close("");
recordDialog.querySelector("form").onsubmit = event => {
  event.preventDefault();
  recordDialog.close();
  const screen = !recordDialog.hasAttribute("data-camera"), choice = { screen, microphone: byId("record-microphone").checked, computer: screen && byId("record-computer").checked, camera: !screen || byId("record-camera").checked };
  run(screen ? "Choose what to record in your browser’s window." : "Allow the camera in your browser.", async () => {
    recording = await recorder.start(choice, account, recorded);
    byId("recording-note").textContent = (recording.quiet ? "The computer’s sound isn’t being recorded, because sharing sound wasn’t turned on or this browser can’t do it. " : "") + (screen ? "Go to what you want to show. Come back here when you’re done, and keep this tab open." : "Keep this tab open while you record.");
    byId("face").hidden = !recording.face;
    byId("face").srcObject = recording.face || null;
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
async function recorded({ id, file, camera, problem }) {
  recording = null;
  byId("face").srcObject = null;
  recordingDialog.close();
  document.title = "Video | CM Apps";
  if (!file) return say(problem ? "The recording stopped: " + problem.message : "Nothing was recorded.", true);
  await openRecording(id, file, camera);
}
async function openRecording(id, file, camera) {
  await start([file], { edits: 1, recording: id });
  if (work) return camera && addCamera(camera);
  // Better an unedited recording than none.
  send(file, file.name);
  say("The recording couldn’t be opened here, so it was downloaded as it is.", true);
}
// The camera goes in a corner, where it can be moved, made bigger or removed.
async function addCamera(file) {
  player.seek(0);
  if (!await add([file], "layer")) return;
  const layer = work.layers.at(-1);
  Object.assign(layer, { size: .18, round: true, flip: true, at: 0 });
  app.putLayer(layer, "1 1");
  app.picked = { clip: work.clips[0].id };
  app.showTab("clip");
  refresh(0);
}

// ---- The start page ----

function askRecord(screen) {
  recordDialog.toggleAttribute("data-camera", !screen);
  byId("record-heading").textContent = screen ? "Record your screen" : "Record yourself";
  recordDialog.showModal();
}
const starts = [
  ["Open a video", "Or photos, or several at once. Project files open here too", "M3 6h13v12H3zM16 10l5-3v10l-5-3", () => app.choose("clip")],
  ["Record your screen", "Show how something works, with your voice", "M3 4h18v12H3zM8 20h8M12 16v4M12 8v4M10 10h4", () => askRecord(true)],
  ["Record yourself", "Use your camera and microphone", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-5 4-7 8-7s8 2 8 7", () => askRecord(false)],
  ["Open from Google Drive", "Choose a video you keep there", "M4 7h6l2 3h8v9H4z", () => fromDrive()]
];
for (const [name, about, look, open] of starts) {
  if (name === "Record your screen" && !recorder.possible()) { byId("phone-note").hidden = false; continue; }
  if (name === "Record yourself" && !recorder.canFilm()) continue;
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
      ...cutOff.map(({ recording, stamp }) => row("Recording that was cut off", until(stamp), () => recover(recording),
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
  const whole = (parts, name) => { const type = (parts[0].data.type || "video/webm").split(";")[0]; return new File(parts.map(({ data }) => data), name + (type.includes("mp4") ? ".mp4" : ".webm"), { type }); };
  const camera = await library.partsOf(library.cameraOf(id)).catch(() => []);
  await openRecording(id, whole(parts, "Recording"), camera.length ? whole(camera, "Camera") : null);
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
  meetStudio();
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
