// The timeline: a ruler, the clips with small pictures and sound waves, and bars for overlays, text and sounds.
import { app, byId, make, button } from "./ui.js";
import { place, total, shown, setTimes, lengthOf, speedOf, layerSpan, soundSpan, clock, PEAKS } from "./timeline.js";
import { names } from "./panels.js";

const strip = byId("strip"), timeline = byId("timeline"), film = byId("film");
const PAD = 14, RULER = 22, FILM = 58, ROW = 26;
let scale = 1, zoom = 1, ghost = null, busy = false;
export const least = .1;
const mostZoom = () => Math.max(1, 200 / ((timeline.clientWidth - PAD * 2) / total(app.work.clips)));
export const zoomedOut = () => zoom <= 1.001;
export const zoomedIn = () => zoom >= mostZoom() - .001;
export function reset() { zoom = 1; timeline.scrollLeft = timeline.scrollTop = 0; }
export const dragging = () => busy;

// Every bar under the clips: what it is, and when it shows.
function bars() {
  const { clips, captions, layers, sounds } = app.work;
  return [["layer", layers.map(item => ({ item, ...layerSpan(clips, item) }))], ["caption", shown(clips, captions).map(({ caption, start, end }) => ({ item: caption, start, end }))], ["sound", sounds.map(item => ({ item, ...soundSpan(clips, item) }))]];
}
export function layOut() {
  if (!timeline.clientWidth || busy) return;
  const { clips } = app.work, { picked } = app;
  zoom = Math.min(zoom, mostZoom());
  scale = (timeline.clientWidth - PAD * 2) / total(clips) * zoom;
  strip.style.width = Math.floor(total(clips) * scale + PAD * 2) + "px";
  const spots = place(clips);
  byId("clips").replaceChildren(...spots.map((spot, at) => clipNode(spot, at, spots)));
  let top = 0;
  const nodes = [];
  for (const [kind, list] of bars()) {
    // Ones that overlap go on rows of their own.
    const rows = [];
    for (const { item, start, end } of list.sort((a, b) => a.start - b.start)) {
      let row = rows.findIndex(until => until <= start + .001);
      if (row < 0) row = rows.length < 4 ? rows.length : 3;
      rows[row] = Math.max(rows[row] || 0, end);
      nodes.push(barNode(kind, item, start, end, top + row * ROW, picked?.[kind] === item.id));
    }
    top += rows.length * ROW;
  }
  byId("bars").replaceChildren(...nodes);
  byId("bars").style.height = Math.max(ROW, top) + "px";
  drawFilm();
}
function clipNode({ clip, from, enter }, at, spots) {
  const chosen = app.picked?.clip === clip.id, node = make("div", { className: "clip" + (chosen ? " picked" : "") }), name = clip.source.kind === "image" ? "Photo " : "Clip ";
  node.style.left = PAD + from * scale + "px";
  node.style.width = Math.max(3, lengthOf(clip) * scale - 2) + "px";
  const face = button("", () => {}, { className: "clip-face", ariaLabel: name + (at + 1) + " of " + spots.length + ", " + clock(lengthOf(clip)) + (clip.muted ? ", muted" : ""), ariaPressed: String(chosen) });
  let dragged = false;
  face.onclick = event => {
    if (dragged) return;
    app.picked = { clip: clip.id };
    if (event.detail) app.player.seek((event.clientX - strip.getBoundingClientRect().left - PAD) / scale);
    app.refreshPicks("clip");
    if (!event.detail) byId("clips").children[at].firstElementChild.focus();
  };
  // Dragging a clip puts it somewhere else. Fingers use the arrows, because dragging scrolls.
  if (spots.length > 1) face.onpointerdown = event => {
    if (event.pointerType === "touch") return;
    let goal = at;
    drag(event, x => {
      if (!dragged) { dragged = busy = true; app.player.pause(); node.classList.add("moving", "carried"); }
      node.style.transform = "translateX(" + x + "px)";
      const middle = from + lengthOf(clip) / 2 + x / scale, others = spots.filter(spot => spot.clip !== clip);
      goal = others.filter(spot => (spot.from + spot.to) / 2 < middle).length;
      const mark = byId("drop-mark"), before = others[goal - 1];
      mark.hidden = goal === at;
      mark.style.left = PAD + (before ? before.to : 0) * scale - 2 + "px";
    }, good => {
      // Drawing the timeline again here would lose the click that follows.
      if (!dragged) return;
      busy = false;
      byId("drop-mark").hidden = true;
      if (good && goal !== at) app.moveClip(clip, goal); else layOut();
    });
  };
  const tags = [clip.muted && clip.source.audio && "Muted", speedOf(clip) !== 1 && speedOf(clip) + "×"].filter(Boolean);
  if (tags.length) face.append(make("span", { className: "tag", textContent: tags.join(", ") }));
  node.append(face);
  if (enter) {
    const mark = make("span", { className: "change", title: "Changes over from the clip before" });
    mark.style.width = Math.max(6, enter * scale) + "px";
    node.append(mark);
  }
  if (chosen) for (const side of ["start", "end"]) node.append(trimmer(node, clip, from, side));
  return node;
}
function barNode(kind, item, start, end, top, chosen) {
  const label = names[kind](item), node = button("", () => app.pick(kind, item, start), { className: "bar " + kind + (chosen ? " picked" : ""), ariaLabel: label + " at " + clock(start), ariaPressed: String(chosen) });
  if (kind === "sound" && item.source.peaks) node.append(wave(item, end - start));
  node.append(make("span", { textContent: label }));
  node.style.left = PAD + start * scale + "px";
  node.style.width = Math.max(4, (end - start) * scale - 2) + "px";
  node.style.top = top + "px";
  node.onpointerdown = event => dragBar(event, node, kind, item, start, end);
  if (chosen) { node.append(make("i", { className: "grip start" })); if (!item.loop) node.append(make("i", { className: "grip end" })); }
  return node;
}
function wave(sound, length) {
  const { peaks } = sound.source, width = Math.min(1500, Math.max(2, Math.round(length * scale))), canvas = make("canvas", { width, height: 22 }), context = canvas.getContext("2d"), long = sound.end - sound.start;
  context.fillStyle = "#5b3b9366";
  for (let x = 0; x < width; x++) {
    const at = Math.floor((sound.start + x / width * length % long) * PEAKS), many = Math.max(1, Math.ceil(length / width * PEAKS));
    let most = 0;
    for (let i = 0; i < Math.min(many, 40); i++) most = Math.max(most, peaks[at + i] || 0);
    const tall = Math.min(1, most * sound.volume) * 20;
    context.fillRect(x, 11 - tall / 2, 1, Math.max(1, tall));
  }
  return canvas;
}

const steps = [.1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
// Drawn behind the clips, only where it can be seen, so that long videos stay quick.
export function drawFilm() {
  if (!app.work) return;
  const { clips } = app.work, width = timeline.clientWidth, height = RULER + FILM, sharp = Math.min(2, devicePixelRatio || 1), left = timeline.scrollLeft - PAD, context = film.getContext("2d");
  if (film.width !== Math.round(width * sharp)) Object.assign(film, { width: Math.round(width * sharp), height: height * sharp });
  film.style.width = width + "px";
  context.setTransform(sharp, 0, 0, sharp, 0, 0);
  context.clearRect(0, 0, width, height);
  const style = getComputedStyle(film), gap = steps.find(value => value * scale >= 64) || 7200;
  context.font = "11px system-ui, sans-serif";
  context.fillStyle = style.color;
  for (let time = Math.max(0, Math.floor(left / scale / gap)) * gap; time <= total(clips) + .001 && time * scale - left < width; time += gap) {
    const x = Math.round(time * scale - left) + .5;
    context.fillRect(x, RULER - 6, 1, 5);
    if (x < width - 34) context.fillText(clock(time, gap < 1), x + 4, RULER - 7);
  }
  for (const { clip, from } of place(clips)) {
    const mine = ghost?.id === clip.id, start = mine ? ghost.start : clip.start, end = mine ? ghost.end : clip.end, speed = speedOf(clip);
    const x = (from + (mine && ghost.side === "start" ? (start - clip.start) / speed : 0)) * scale - left, wide = Math.max(1, (end - start) / speed * scale - 2);
    if (x > width || x + wide < 0) continue;
    context.save();
    context.beginPath();
    context.roundRect(x, RULER, wide, FILM, 7);
    context.clip();
    context.fillStyle = "#26352f";
    context.fillRect(x, RULER, wide, FILM);
    const { thumbs, peaks } = clip.source;
    if (thumbs.length) {
      const tile = Math.max(8, thumbs[0].canvas.width / thumbs[0].canvas.height * FILM);
      for (let at = Math.max(0, Math.floor(-x / tile)); at * tile < wide && x + at * tile < width; at++) {
        const time = start + (at + .5) * tile / scale * speed;
        const near = thumbs.reduce((best, thumb) => Math.abs(thumb.at - time) < Math.abs(best.at - time) ? thumb : best);
        context.drawImage(near.canvas, x + at * tile, RULER, tile + .5, FILM);
      }
    }
    if (peaks && !clip.muted) {
      const base = RULER + FILM, per = PEAKS / scale * speed;
      context.fillStyle = "#0007";
      context.fillRect(Math.max(0, x), base - 18, Math.min(width, wide + 2), 18);
      context.fillStyle = "#8fe0bd";
      for (let at = Math.max(0, Math.floor(-x)); at < wide && x + at < width; at++) {
        const first = Math.floor(start * PEAKS + at * per);
        let most = 0;
        for (let i = 0; i <= Math.min(per, 60); i++) most = Math.max(most, peaks[first + i] || 0);
        const tall = Math.min(1, most * clip.volume) * 17;
        context.fillRect(x + at, base - tall, 1, tall);
      }
    }
    context.restore();
  }
}
let filmFrame;
export function drawFilmSoon() { cancelAnimationFrame(filmFrame); filmFrame = requestAnimationFrame(drawFilm); }
timeline.addEventListener("scroll", drawFilmSoon);
timeline.addEventListener("wheel", event => { if ((event.ctrlKey || event.metaKey) && app.work) { event.preventDefault(); zoomBy(event.deltaY < 0 ? 1.25 : .8); } }, { passive: false });

export function showNeedle(time) {
  const x = time * scale;
  byId("needle").style.transform = "translateX(" + (PAD + x) + "px)";
  if (app.player.playing && (x < timeline.scrollLeft || x > timeline.scrollLeft + timeline.clientWidth - 60)) timeline.scrollLeft = x - 40;
}
export function keepInView() {
  const x = app.player.time * scale;
  if (x < timeline.scrollLeft || x > timeline.scrollLeft + timeline.clientWidth - 40) timeline.scrollLeft = x - timeline.clientWidth / 2;
}
export function zoomBy(by) {
  const middle = app.player.time * scale - timeline.scrollLeft;
  zoom = Math.min(mostZoom(), Math.max(1, zoom * by));
  layOut();
  timeline.scrollLeft = app.player.time * scale - middle;
  drawFilm();
  showNeedle(app.player.time);
  app.showTools();
}

// ---- Dragging ----

export function drag(event, move, done) {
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
const trimmed = (clip, side, time) => side === "start" ? { start: Math.min(clip.end - least * speedOf(clip), Math.max(0, time)) } : { end: Math.max(clip.start + least * speedOf(clip), Math.min(clip.source.duration, time)) };
export function trim(clip, side, time) {
  app.change(() => Object.assign(clip, trimmed(clip, side, time)));
  const { from, to } = place(app.work.clips).find(spot => spot.clip === clip);
  app.refresh(side === "start" ? from : to - .04);
  byId("announce").textContent = "The clip is now " + clock(lengthOf(clip)) + " long.";
}
function trimmer(node, clip, from, side) {
  const speed = speedOf(clip), handle = button("", null, { className: "handle " + side, ariaLabel: side === "start" ? "Trim the start" : "Trim the end", title: side === "start" ? "Drag to trim the start" : "Drag to trim the end" });
  handle.onpointerdown = event => {
    event.preventDefault();
    event.stopPropagation();
    app.player.pause();
    drag(event, x => {
      busy = true;
      ghost = { id: clip.id, side, start: clip.start, end: clip.end, ...trimmed(clip, side, clip[side] + x / scale * speed) };
      node.style.left = PAD + (from + (side === "start" ? (ghost.start - clip.start) / speed : 0)) * scale + "px";
      node.style.width = Math.max(3, (ghost.end - ghost.start) / speed * scale - 2) + "px";
      node.classList.add("moving");
      // The picture shows the frame at the edge being moved.
      app.preview({ ...clip, enter: null, motion: "none", start: ghost.start, end: ghost.end }, side === "start" ? 0 : (ghost.end - ghost.start) / speed - .04);
      byId("clock").textContent = clock((ghost.end - ghost.start) / speed) + " long";
      drawFilmSoon();
    }, good => {
      const value = ghost?.[side];
      ghost = null;
      busy = false;
      app.view = null;
      if (good && value !== undefined) trim(clip, side, value); else app.refresh();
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

// Pulls a time to the line that shows the moment, or to where something else starts or ends.
function snap(time, item) {
  const near = 7 / scale, spots = [0, app.player.time, ...place(app.work.clips).flatMap(({ from, to }) => [from, to]), ...bars().flatMap(([, list]) => list.filter(bar => bar.item !== item).flatMap(({ start, end }) => [start, end]))];
  const best = spots.reduce((best, spot) => Math.abs(spot - time) < Math.abs(best - time) ? spot : best);
  return Math.abs(best - time) < near ? best : time;
}
// Gives something new times, and says when it should be shown again.
export function setSpan(kind, item, start, end, side) {
  const { clips } = app.work, last = total(clips);
  if (kind === "caption") return setTimes(clips, item, start, end);
  start = Math.min(Math.max(0, start), last - least);
  const old = kind === "layer" ? layerSpan(clips, item) : soundSpan(clips, item);
  if (kind === "layer") {
    // Taking off the start of a video that lies on top skips that much of it.
    const video = item.source?.kind === "video";
    if (video && side === "start") { start = Math.max(start, old.start - item.start); item.start = Math.max(0, item.start + start - old.start); }
    item.at = start;
    item.length = Math.max(least, Math.min(end - start, video ? item.source.duration - item.start : Infinity));
  } else {
    if (side === "start") { start = Math.max(start, old.start - item.start); const by = Math.min(start - old.start, item.end - item.start - least); item.start += by; item.at = old.start + by; }
    else { item.at = start; if (side === "end") item.end = Math.min(item.source.duration, item.start + Math.max(least, end - start)); }
  }
}
function dragBar(event, node, kind, item, start, end) {
  const chosen = app.picked?.[kind] === item.id;
  if (event.pointerType === "touch" && !chosen) return;
  const box = node.getBoundingClientRect(), near = event.pointerType === "touch" ? 18 : 9, last = total(app.work.clips);
  let side = chosen && box.width > near * 3 ? event.clientX - box.left < near ? "start" : box.right - event.clientX < near ? "end" : "" : "", times = [start, end];
  if (item.loop && side === "end") side = "";
  drag(event, x => {
    const by = x / scale;
    busy = true;
    if (side === "start") times = [Math.min(end - least, Math.max(0, snap(start + by, item))), end];
    else if (side === "end") times = [start, Math.min(last, Math.max(start + least, snap(end + by, item)))];
    else {
      const long = end - start, first = snap(start + by, item), other = snap(end + by, item), to = first !== start + by ? first : other !== end + by ? other - long : first;
      const at = Math.min(kind === "caption" ? last - long : last - least, Math.max(0, to));
      times = [at, at + long];
    }
    node.style.left = PAD + times[0] * scale + "px";
    node.style.width = Math.max(4, (times[1] - times[0]) * scale - 2) + "px";
    node.classList.add("moving");
  }, good => {
    const moved = busy;
    busy = false;
    if (!good) return moved ? layOut() : undefined;
    // The click that follows a drag would choose the old time.
    node.onclick = null;
    app.change(() => setSpan(kind, item, times[0], times[1], side));
    app.picked = { [kind]: item.id };
    app.showTab(kind);
    app.refresh(side === "end" ? Math.max(times[0], times[1] - .05) : Math.min(times[0], last));
  });
}

const ruler = byId("ruler");
ruler.onpointerdown = event => {
  const seek = next => app.player.seek((next.clientX - strip.getBoundingClientRect().left - PAD) / scale);
  if (event.button) return;
  app.player.pause();
  ruler.setPointerCapture(event.pointerId);
  seek(event);
  ruler.onpointermove = seek;
  ruler.onpointerup = ruler.onpointercancel = () => { ruler.onpointermove = null; };
};
