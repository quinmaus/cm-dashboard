// Where clips and captions fall in the finished video, and how captions look. Times are in seconds.
// A clip is a stretch of one opened video. A caption belongs to a clip and to a moment of that clip's video,
// so it stays with what is being said when something earlier is trimmed, removed or moved.

const same = (first, second) => Math.abs(first - second) < .002;
export const lengthOf = clip => clip.end - clip.start;
export const total = clips => clips.reduce((sum, clip) => sum + lengthOf(clip), 0);
export function place(clips) {
  let from = 0;
  return clips.map(clip => ({ clip, from, to: from += lengthOf(clip) }));
}
// Two clips play straight through when nothing was cut out between them.
export const continues = (first, second) => Boolean(first && second) && first.source === second.source && same(first.end, second.start) && Boolean(first.muted) === Boolean(second.muted);
export function locate(clips, time) {
  const spots = place(clips), found = spots.findIndex(({ to }) => time < to - .0005), index = found < 0 ? spots.length - 1 : found;
  const { clip, from } = spots[index];
  return { index, clip, from, at: Math.min(clip.end, Math.max(clip.start, clip.start + time - from)) };
}

// When each caption shows. One whose moment was cut out is left off, and comes back if the cut is undone.
export function shown(clips, captions) {
  const spots = place(clips), end = total(clips), list = [];
  for (const caption of captions) {
    let index = spots.findIndex(({ clip }) => clip.id === caption.clip);
    if (index < 0) continue;
    const { clip, from } = spots[index];
    const start = from + Math.max(0, caption.at - clip.start), stop = from + caption.at + caption.length - clip.start;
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
  Object.assign(caption, { clip: clip.id, at, length: end - start, over: false });
  const spot = shown(clips, [caption])[0];
  caption.over = Boolean(spot) && spot.end < end - .002;
}
// Cuts the clip under this moment in two. False when it is too close to an edge.
export function split(clips, captions, time, id) {
  const { index, clip, at } = locate(clips, time);
  if (at - clip.start < .1 || clip.end - at < .1) return false;
  clips.splice(index, 1, { ...clip, end: at }, { ...clip, id, start: at });
  for (const caption of captions) if (caption.clip === clip.id && caption.at >= at - .001) caption.clip = id;
  return true;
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

// ---- Drawing captions, the same way on the page and in the finished video ----

const sizes = { small: .044, medium: .06, large: .085 };
function wrap(context, text, width) {
  const lines = [];
  for (const line of text.split("\n")) {
    let current = "";
    for (const word of line.split(/\s+/).filter(Boolean)) {
      const longer = current ? current + " " + word : word;
      if (context.measureText(longer).width <= width) { current = longer; continue; }
      if (current) lines.push(current);
      current = "";
      // A word wider than the picture, or text without spaces, breaks where it has to.
      for (const letter of word) {
        if (current && context.measureText(current + letter).width > width) { lines.push(current); current = ""; }
        current += letter;
      }
    }
    lines.push(current);
  }
  return lines;
}
export function draw(context, width, height, captions) {
  const base = Math.min(height, width * .8), gap = base * .05;
  const blocks = captions.filter(caption => caption.text.trim()).map(caption => {
    const size = Math.max(6, base * sizes[caption.size]);
    context.font = "600 " + size + 'px Arial, "Liberation Sans", Helvetica, sans-serif';
    const lines = wrap(context, caption.text.trim(), width * .88);
    return { caption, size, lines, font: context.font, line: size * 1.25, height: lines.length * size * 1.25 };
  });
  context.save();
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.lineJoin = "round";
  for (const spot of ["top", "middle", "bottom"]) {
    const group = blocks.filter(({ caption }) => caption.place === spot), tall = group.reduce((sum, block) => sum + block.height + gap * .4, -gap * .4);
    let y = spot === "top" ? gap : spot === "middle" ? (height - tall) / 2 : height - gap - tall;
    for (const { caption, size, lines, font, line, height: block } of group) {
      context.font = font;
      lines.forEach((text, at) => {
        const top = y + at * line, baseline = top + line / 2 + size * .35;
        if (caption.look === "box") {
          const wide = context.measureText(text).width + size * .7;
          context.fillStyle = "#000b";
          if (text) context.fillRect((width - wide) / 2, top, wide, line + (at < lines.length - 1 && lines[at + 1] ? 0 : size * .04));
        } else {
          context.strokeStyle = "#000";
          context.lineWidth = size * .18;
          context.strokeText(text, width / 2, baseline);
        }
        context.fillStyle = caption.look === "yellow" ? "#ffe14d" : "#fff";
        context.fillText(text, width / 2, baseline);
      });
      y += block + gap * .4;
    }
  }
  context.restore();
}
