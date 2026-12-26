// Where everything falls in the finished video. Times are in seconds.
// A clip is a stretch of one opened video, or a photo. A caption belongs to a clip and to a moment of that clip's
// video, so it stays with what is being said when something earlier is trimmed, removed or moved. Overlays and
// sounds have a time in the finished video, and follow the clip they start on when the clips change.

const same = (first, second) => Math.abs(first - second) < .002;
const between = (value, low, high) => Math.min(high, Math.max(low, value));
export const plainClip = { speed: 1, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, fit: "contain", zoom: 1, x: 0, y: 0, turn: 0, flip: false, motion: "none", look: null, enter: null };
export const speedOf = item => item.speed || 1;
export const lengthOf = clip => (clip.end - clip.start) / speedOf(clip);
// How long a clip overlaps the one before it, for the change between them.
export function overlap(clips, index) {
  const clip = clips[index], before = clips[index - 1];
  return before && clip?.enter ? Math.min(clip.enter.length, lengthOf(before) / 2, lengthOf(clip) / 2) : 0;
}
export function place(clips) {
  let end = 0;
  return clips.map((clip, index) => { const enter = overlap(clips, index), from = end - enter; return { clip, from, to: end = from + lengthOf(clip), enter }; });
}
export const total = clips => place(clips).at(-1)?.to || 0;
// Two clips play straight through when nothing was cut out between them.
export const continues = (first, second) => Boolean(first && second) && first.source === second.source && same(first.end, second.start) && speedOf(first) === speedOf(second) && !second.enter;
export function locate(clips, time) {
  const spots = place(clips), found = spots.findIndex(({ to }) => time < to - .0005), index = found < 0 ? spots.length - 1 : found;
  const { clip, from } = spots[index];
  return { index, clip, from, at: between(clip.start + (time - from) * speedOf(clip), clip.start, clip.end) };
}

// When each caption shows. One whose moment was cut out is left off, and comes back if the cut is undone.
export function shown(clips, captions) {
  const spots = place(clips), end = total(clips), list = [];
  for (const caption of captions) {
    let index = spots.findIndex(({ clip }) => clip.id === caption.clip);
    if (index < 0) continue;
    const { clip, from } = spots[index], speed = speedOf(clip);
    const start = from + Math.max(0, caption.at - clip.start) / speed, stop = from + (caption.at + caption.length - clip.start) / speed;
    if (caption.at >= clip.end || stop <= from) continue;
    // It ends with its clip, unless the next one carries on or the person chose a later time.
    while (index + 1 < spots.length && spots[index].clip.source === spots[index + 1].clip.source && same(spots[index].clip.end, spots[index + 1].clip.start)) index++;
    list.push({ caption, start, end: Math.min(stop, caption.over ? end : spots[index].to) });
  }
  return list.sort((a, b) => a.start - b.start);
}
export function setTimes(clips, caption, start, end) {
  const last = total(clips);
  start = Math.min(Math.max(0, start), Math.max(0, last - .1));
  end = Math.min(Math.max(start + .1, end), last);
  const { clip, at } = locate(clips, start);
  Object.assign(caption, { clip: clip.id, at, length: (end - start) * speedOf(clip), over: false });
  const spot = shown(clips, [caption])[0];
  caption.over = Boolean(spot) && spot.end < end - .002;
}
// Cuts the clip under this moment in two. False when it is too close to an edge.
export function split(clips, captions, time, id) {
  const { index, clip, at } = locate(clips, time), speed = speedOf(clip);
  if ((at - clip.start) / speed < .1 || (clip.end - at) / speed < .1) return false;
  clips.splice(index, 1, { ...clip, end: at, fadeOut: 0 }, { ...clip, id, start: at, fadeIn: 0, enter: null });
  for (const caption of captions) if (caption.clip === clip.id && caption.at >= at - .001) caption.clip = id;
  return true;
}

// Where overlays and sounds go after the clips changed: with the moment they started on, if it is still there.
export function follow(before, after, items) {
  const shape = clips => JSON.stringify(clips.map(({ id, start, end, speed, enter }) => [id, start, end, speed, enter]));
  if (!before.length || !after.length || shape(before) === shape(after)) return;
  const spots = place(after), end = total(after);
  for (const item of items) {
    // Something that starts with the video keeps starting with it.
    if (item.at < .002) continue;
    const { clip, at } = locate(before, item.at), holds = ({ clip: other }) => other.source === clip.source && at >= other.start - .002 && at < other.end - .0005;
    const kept = spots.find(({ clip: other }) => other.id === clip.id), spot = [kept, ...spots].find(found => found && holds(found));
    if (spot) item.at = spot.from + Math.max(0, at - spot.clip.start) / speedOf(spot.clip);
    else if (kept) item.at = at < kept.clip.start ? kept.from : kept.to;
    item.at = between(item.at, 0, Math.max(0, end - .1));
  }
}

// ---- What plays when ----

export function layerSpan(clips, layer) { const end = total(clips), start = Math.min(layer.at, Math.max(0, end - .1)); return { start, end: Math.min(end, start + layer.length) }; }
export function soundSpan(clips, sound) { const end = total(clips), start = Math.min(sound.at, Math.max(0, end - .1)); return { start, end: sound.loop ? end : Math.min(end, start + sound.end - sound.start) }; }

// Every stretch of a file that has to run: { key, kind, item, source, start, speed, from, to }. Clips that carry straight
// on share one stretch when `joined`, so that playing them doesn't have to jump.
export function runs({ clips, layers, sounds }, joined) {
  const list = [], spots = place(clips);
  spots.forEach(({ clip, from, to }, index) => {
    const last = list.at(-1);
    if (joined && last && continues(spots[index - 1]?.clip, clip)) { last.to = to; last.clips.push(clip.id); }
    else list.push({ key: clip.id, kind: "clip", item: clip, clips: [clip.id], source: clip.source, start: clip.start, speed: speedOf(clip), from, to });
  });
  for (const layer of layers) if (layer.source?.kind === "video") {
    const { start, end } = layerSpan(clips, layer), begin = layer.start || 0;
    list.push({ key: layer.id, kind: "layer", item: layer, source: layer.source, start: begin, speed: 1, from: start, to: Math.min(end, start + layer.source.duration - begin) });
  }
  for (const sound of sounds) {
    const { start, end } = soundSpan(clips, sound), long = Math.max(.1, sound.end - sound.start);
    for (let at = start, turn = 0; at < end - .001; at += long, turn++) list.push({ key: sound.id + (turn ? "/" + turn : ""), kind: "sound", item: sound, source: sound.source, start: sound.start, speed: 1, from: at, to: Math.min(end, at + long) });
  }
  return list;
}

// How loud something is at a moment, from 0 to 2.
const ramp = (time, length) => length > 0 ? between(time / length, 0, 1) : 1;
export function loudness(project, quieter) {
  const spots = place(project.clips), byClip = new Map(spots.map((spot, index) => [spot.clip.id, { ...spot, leave: spots[index + 1]?.enter || 0 }]));
  const spans = new Map([...project.layers.map(layer => [layer.id, layerSpan(project.clips, layer)]), ...project.sounds.map(sound => [sound.id, soundSpan(project.clips, sound)])]);
  const clip = (id, time) => {
    const { clip, from, to, enter, leave } = byClip.get(id);
    return clip.muted ? 0 : clip.volume * ramp(time - from, clip.fadeIn) * ramp(to - time, clip.fadeOut) * ramp(time - from, enter) * ramp(to - time, leave);
  };
  return (run, time) => {
    if (run.kind === "clip") return clip((run.clips.length > 1 && run.clips.find(id => time < byClip.get(id).to)) || run.clips.at(-1), time);
    const { item } = run, { start, end } = spans.get(item.id);
    if (item.muted) return 0;
    return item.volume * ramp(time - start, item.fadeIn) * ramp(end - time, item.fadeOut) * (item.duck ? quieter(time) : 1);
  };
}
// Music marked to do so goes down to a quarter while a clip or a voice is heard, and comes back up after it.
const STEP = .05;
export function ducking(project) {
  if (!project.sounds.some(sound => sound.duck)) return () => 1;
  const count = Math.ceil(total(project.clips) / STEP) + 1, heard = new Uint8Array(count), level = loudness({ ...project, sounds: project.sounds.filter(sound => !sound.duck) }, () => 1);
  for (const run of runs(project)) {
    const { peaks } = run.source;
    if (!peaks || run.item.duck) continue;
    for (let at = Math.ceil(run.from / STEP); at * STEP < run.to && at < count; at++) {
      const time = at * STEP, spot = Math.floor((run.start + (time - run.from) * run.speed) * PEAKS);
      if (Math.max(peaks[spot] || 0, peaks[spot + 1] || 0, peaks[spot + 2] || 0) * level(run, time) > .035) heard[at] = 1;
    }
  }
  const curve = new Float32Array(count).fill(1);
  // Down a little before someone speaks, and up again half a second after.
  let until = -1;
  for (let at = 0; at < count; at++) { if (heard[Math.min(count - 1, at + 5)]) until = at + 15; if (at <= until) curve[at] = .25; }
  for (let at = 1; at < count; at++) curve[at] = Math.min(curve[at], curve[at - 1] + .06);
  for (let at = count - 2; at >= 0; at--) curve[at] = Math.min(curve[at], curve[at + 1] + .15);
  return time => { const spot = between(time / STEP, 0, count - 1), low = Math.floor(spot), high = Math.min(count - 1, low + 1); return curve[low] + (curve[high] - curve[low]) * (spot - low); };
}

// ---- Quiet parts ----

export const PEAKS = 50; // How many loudness values are kept for each second of sound.
// The stretches of a clip worth keeping when gaps where nobody speaks are cut out.
export function spoken(clip, least = .7, margin = .15) {
  const { peaks } = clip.source, first = Math.floor(clip.start * PEAKS), last = Math.min(peaks.length, Math.ceil(clip.end * PEAKS));
  const sorted = Float32Array.from(peaks.subarray(first, last)).sort(), loud = sorted[Math.floor(sorted.length * .95)] || 0, limit = Math.max(.01, loud * .08), parts = [];
  if (loud < .01) return null;
  for (let at = first; at < last; at++) {
    if (peaks[at] <= limit) continue;
    const from = Math.max(clip.start, at / PEAKS - margin), to = Math.min(clip.end, (at + 1) / PEAKS + margin), before = parts.at(-1);
    if (before && from - before.end < Math.max(.05, least - margin * 2)) before.end = to; else parts.push({ start: from, end: to });
  }
  // A gap at either end is only worth cutting when it is long too.
  if (parts.length && parts[0].start - clip.start < least - margin * 2) parts[0].start = clip.start;
  if (parts.length && clip.end - parts.at(-1).end < least - margin * 2) parts.at(-1).end = clip.end;
  return parts.filter(({ start, end }) => end - start > .1);
}
// The volume that brings a clip to an ordinary loudness.
export function evenVolume({ source, start, end }) {
  const loud = Float32Array.from(source.peaks.subarray(Math.floor(start * PEAKS), Math.ceil(end * PEAKS))).sort(), high = loud[Math.floor(loud.length * .95)] || 0;
  return high < .01 ? 1 : between(Math.round(.6 / high * 20) / 20, .2, 3);
}

export function clock(time, exact = true) {
  const tenths = Math.max(0, exact ? Math.round(time * 10) : Math.floor(time) * 10), hours = Math.floor(tenths / 36000), minutes = Math.floor(tenths / 600) % 60;
  const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, "0") + (exact ? "." + tenths % 10 : "");
  return (hours ? hours + ":" + String(minutes).padStart(2, "0") : minutes) + ":" + seconds;
}
// Reads "75", "1:15" and "1:15.5". Null when it isn't a time.
export function readClock(text) {
  if (!/^\s*(\d+:){0,2}\d+([.,]\d*)?\s*$/.test(text)) return null;
  return text.trim().replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
}
export function subtitles(list) {
  const stamp = time => { const ms = Math.round(time * 1000), pad = (value, size = 2) => String(value).padStart(size, "0"); return pad(Math.floor(ms / 3600000)) + ":" + pad(Math.floor(ms / 60000) % 60) + ":" + pad(Math.floor(ms / 1000) % 60) + "," + pad(ms % 1000, 3); };
  // A blank line would end the caption early.
  return list.map(({ caption, start, end }, at) => (at + 1) + "\n" + stamp(start) + " --> " + stamp(end) + "\n" + caption.text.trim().replace(/\n\s*\n/g, "\n") + "\n").join("\n");
}
// Reads .srt and .vtt files into { start, end, text }.
export function readSubtitles(text) {
  const time = stamp => stamp.trim().replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0), list = [];
  for (const block of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n"), at = lines.findIndex(line => line.includes("-->"));
    if (at < 0) continue;
    const [start, end] = lines[at].split("-->").map(part => time(part.trim().split(/\s/)[0]));
    const words = lines.slice(at + 1).join("\n").replace(/<[^>]*>|\{\\[^}]*\}/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
    if (words && end > start) list.push({ start, end, text: words.slice(0, 500) });
  }
  return list;
}
