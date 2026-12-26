// The panel beside the picture. Each tab shows what can be changed about clips, text, sounds, overlays or the frame.
import { app, byId, uid, make, button } from "./ui.js";
import { place, total, shown, setTimes, lengthOf, speedOf, layerSpan, soundSpan, spoken, evenVolume, clock, readClock } from "./timeline.js";
import { looks, changes, fonts, shapes } from "./compose.js";
import { readPeaks } from "./sound.js";
import { setSpan } from "./strip.js";

const marks = { blur: "Blur", box: "Box", arrow: "Arrow", spot: "Spotlight" };
export const names = { caption: item => item.text.trim() || "Text", layer: item => item.source ? item.source.name : marks[item.kind], sound: item => item.source.name };
export const plainLayer = { size: .35, x: .5, y: .5, tall: .3, seen: 1, soft: false, round: false, flip: false, start: 0, length: 5, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, color: "#ff3b30", angle: 0, look: null, key: null };
export const plainSound = { start: 0, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false, muted: false };

const panel = byId("panel"), tabs = { clip: "Clip", caption: "Text", sound: "Sound", layer: "Overlay", frame: "Frame" };
let tab = "clip", last = null;
const open = new Set(["sound", "picture", "change"]);
for (const [name, text] of Object.entries(tabs)) byId("tabs").append(button(text, () => { app.showTab(name); showPanel(); }, { id: "tab-" + name, role: "tab" }));
byId("tabs").onkeydown = event => {
  const way = { ArrowLeft: -1, ArrowRight: 1 }[event.key], list = [...byId("tabs").children];
  if (!way) return;
  event.preventDefault();
  event.stopPropagation();
  const next = list.at((list.indexOf(event.target) + way) % list.length);
  next.focus();
  next.click();
};
app.showTab = name => { tab = name; };

// ---- Controls ----

const part = (node, name) => { node.dataset.part = name; return node; };
const small = (text, run, name, values) => part(button(text, run, { className: "small", ...values }), name);
// Every change ends by showing the video again.
const change = task => { app.change(task); app.refresh(); };
const field = (label, ...inside) => make("label", {}, label, ...inside);
function choose(name, label, choices, value, set) {
  const select = part(make("select", {}, ...Object.entries(choices).map(([value, text]) => make("option", { value, textContent: text }))), name);
  select.value = String(value);
  select.onchange = () => change(() => set(select.value));
  return field(label, select);
}
const percent = value => Math.round(value * 100) + "%";
function slider(name, label, value, [min, max, step], show, set) {
  const out = make("output", { textContent: show(value) }), input = part(make("input", { type: "range", min, max, step, value, ariaLabel: label }), name);
  // The whole drag is one step to undo.
  input.oninput = () => { app.edit(name, () => set(Number(input.value))); out.textContent = show(Number(input.value)); app.paint(); };
  input.onchange = () => { app.settle(); app.refresh(); };
  return make("label", { className: "slide" }, make("span", {}, label, out), input);
}
function tick(name, label, value, set) {
  const input = part(make("input", { type: "checkbox", checked: value }), name);
  input.onchange = () => change(() => set(input.checked));
  return make("label", { className: "tick" }, input, make("span", {}, label));
}
const chips = (label, choices, value, set) => make("div", { className: "chips", role: "group", ariaLabel: label }, ...Object.entries(choices).map(([name, text]) => small(text, () => change(() => set(name)), "chip-" + name, { ariaPressed: String(name === value) })));
function group(name, title, ...inside) {
  const node = make("details", { className: "group", open: open.has(name) }, part(make("summary", { textContent: title }), "group-" + name), make("div", { className: "group-body" }, ...inside.flat().filter(Boolean)));
  node.ontoggle = () => { if (node.isConnected) open[node.open ? "add" : "delete"](name); };
  return node;
}
const fades = { 0: "None", .3: "Quick", 1: "1 second", 2: "2 seconds", 4: "4 seconds" };
const nearest = (choices, value) => Object.keys(choices).reduce((best, key) => Math.abs(key - value) < Math.abs(best - value) ? key : best);
const fading = item => make("div", { className: "pair" }, choose("fadeIn", "Fade in", fades, nearest(fades, item.fadeIn), value => { item.fadeIn = Number(value); }), choose("fadeOut", "Fade out", fades, nearest(fades, item.fadeOut), value => { item.fadeOut = Number(value); }));
const volume = item => slider("volume", "Volume", item.volume, [0, 2, .05], percent, value => { item.volume = value; });
function timeField(name, value, save) {
  const input = part(make("input", { value: clock(value), inputMode: "text", autocomplete: "off", ariaLabel: name + " time" }), name);
  input.onchange = () => { const typed = readClock(input.value); if (typed === null) { input.value = clock(value); return app.say("Type a time such as 1:05 or 0:07.5."); } save(typed); };
  return make("div", { className: "time" }, make("label", {}, name, input), small("Now", () => save(app.player.time), name + "-now", { ariaLabel: name + " at the moment shown", title: "Use the moment shown" }));
}
function times(kind, item, start, end, what) {
  const set = (from, to, side) => change(() => setSpan(kind, item, from, to, side));
  const first = timeField("Start", start, value => set(value, value + end - start));
  if (item.loop) return make("div", { className: "times" }, first);
  return make("div", { className: "times" }, first, timeField("End", end, value => value <= start ? app.say(what + " has to end after it starts.") : set(start, value, "end")));
}
const lookSettings = { light: "Brightness", contrast: "Contrast", color: "Color", warmth: "Warmth", edges: "Dark edges" };
function colors(item, many) {
  const same = (first, second) => JSON.stringify(Object.entries(first || {}).filter(([, value]) => value).sort()) === JSON.stringify(Object.entries(second || {}).filter(([, value]) => value).sort());
  const now = Object.keys(looks).find(name => same(looks[name][1], item.look));
  return group("colors", "Colors", chips("Looks", Object.fromEntries(Object.entries(looks).map(([name, [text]]) => [name, text])), now, name => { item.look = looks[name][1]; }),
    Object.entries(lookSettings).map(([name, label]) => slider("look-" + name, label, item.look?.[name] || 0, [name === "edges" ? 0 : -1, 1, .05], percent, value => { item.look = { ...item.look, [name]: value }; })), many);
}

// ---- A clip ----

const speeds = { .25: "¼×", .5: "½×", .75: "¾×", 1: "Normal", 1.25: "1¼×", 1.5: "1½×", 2: "2×", 3: "3×", 4: "4×" };
function clipPanel() {
  const { clips } = app.work, clip = app.current(), at = clips.indexOf(clip), { source } = clip, photo = source.kind === "image", nodes = [];
  nodes.push(make("p", { className: "about" }, make("strong", { textContent: (photo ? "Photo " : "Clip ") + (at + 1) + " of " + clips.length }), " " + source.name));
  if (photo) {
    const input = part(make("input", { value: clock(lengthOf(clip)), autocomplete: "off" }), "long");
    input.onchange = () => { const typed = readClock(input.value); if (!typed) { input.value = clock(lengthOf(clip)); return app.say("Type a time such as 0:05."); } change(() => { clip.end = clip.start + Math.min(3600, Math.max(.1, typed)); }); };
    nodes.push(field("Shows for", input));
  } else nodes.push(group("sound", "Speed and sound", choose("speed", "Speed", speeds, speedOf(clip), value => { clip.speed = Number(value); }), source.audio ? [volume(clip), fading(clip), make("div", { className: "row" }, small("Even out the volume", () => evenOut(clip), "even", { title: "Bring this clip to an ordinary loudness" }), small("Cut out quiet gaps", () => cutGaps(clip), "gaps", { title: "Remove the parts where nobody speaks" }))] : make("p", { textContent: "This clip has no sound." })));
  nodes.push(group("picture", "Picture", make("div", { className: "pair" }, choose("fit", "Fit", { contain: "Show all of it", cover: "Fill the frame" }, clip.fit, value => { clip.fit = value; }),
    choose("motion", "Movement", { none: "None", in: "Slowly zoom in", out: "Slowly zoom out", left: "Drift left", right: "Drift right" }, clip.motion, value => { clip.motion = value; })),
    slider("zoom", "Zoom", clip.zoom, [1, 5, .05], percent, value => { clip.zoom = value; }),
    clip.zoom > 1 || clip.fit === "cover" ? make("p", { textContent: "Drag the picture to choose the part that shows." }) : null,
    make("div", { className: "row" }, small("Turn", () => change(() => { clip.turn = (clip.turn + 90) % 360; }), "turn"), small("Flip", () => change(() => { clip.flip = !clip.flip; }), "flip", { ariaPressed: String(clip.flip) }),
      small("Reset", () => change(() => Object.assign(clip, { fit: "contain", zoom: 1, x: 0, y: 0, turn: 0, flip: false, motion: "none" })), "reset"))));
  nodes.push(colors(clip, clips.length > 1 ? small("Use these colors for every clip", () => change(() => { for (const other of clips) other.look = clip.look; }), "colors-all") : null));
  if (clips.length > 1) nodes.push(group("change", "Change between clips", at ? make("div", { className: "pair" }, choose("enter", "From the clip before", { none: "Straight cut", ...changes }, clip.enter?.kind || "none", value => { clip.enter = value === "none" ? null : { kind: value, length: clip.enter?.length || 1 }; }),
    clip.enter ? choose("enter-length", "Lasts", { .5: "½ second", 1: "1 second", 1.5: "1½ seconds", 2: "2 seconds" }, clip.enter.length, value => { clip.enter = { ...clip.enter, length: Number(value) }; }) : "") : make("p", { textContent: "This is the first clip. Choose a later one to say how it appears." }),
    at ? small("Use between all clips", () => change(() => { clips.forEach((other, index) => { if (index) other.enter = clip.enter; }); }), "enter-all") : null));
  nodes.push(make("div", { className: "row" }, photo ? "" : small("Freeze this frame", () => app.freeze(), "freeze", { title: "Hold the picture shown for two seconds" }), small("Copy clip", () => app.copy(), "copy")));
  return nodes;
}
async function heard(clip) {
  const mine = app.work;
  if (!clip.source.heard) app.say("Listening to the sound…");
  await readPeaks(clip.source, app.drawSoon);
  if (app.work !== mine || !mine.clips.includes(clip)) return false;
  app.say("");
  return true;
}
async function evenOut(clip) { if (await heard(clip)) { change(() => { clip.volume = evenVolume(clip); }); app.say("The volume is now " + percent(clip.volume) + "."); } }
async function cutGaps(clip) {
  if (!await heard(clip)) return;
  const parts = spoken(clip), before = lengthOf(clip);
  const kept = parts?.reduce((sum, { start, end }) => sum + end - start, 0) / speedOf(clip);
  if (!parts?.length || before - kept < .2) return app.say("No quiet gaps were found in this clip.");
  change(() => {
    const { work } = app, pieces = parts.map(({ start, end }, at) => ({ ...clip, id: at ? uid() : clip.id, start, end, enter: at ? null : clip.enter, fadeIn: at ? 0 : clip.fadeIn, fadeOut: at < parts.length - 1 ? 0 : clip.fadeOut }));
    work.clips.splice(work.clips.indexOf(clip), 1, ...pieces);
    // Text keeps its moment, or goes to the next part that is left.
    for (const caption of work.captions) if (caption.clip === clip.id) {
      const piece = pieces.find(({ end }) => caption.at < end - .05) || pieces.at(-1);
      caption.clip = piece.id;
      caption.at = Math.min(Math.max(caption.at, piece.start), piece.end - .05);
      caption.over = true;
    }
    app.picked = { clip: clip.id };
  });
  app.say("Took out " + clock(before - kept) + " of quiet in " + Math.max(1, parts.length - 1) + (parts.length > 2 ? " places." : " place."));
}

// ---- Lists of text, sounds and overlays ----

function itemRow(kind, item, about, chosen, details) {
  const row = make("li", { className: chosen ? "picked" : "" });
  row.dataset.id = item.id;
  const remove = small("×", () => app.remove(kind, item), "remove", { ariaLabel: "Remove " + names[kind](item), title: "Remove" });
  if (!chosen) {
    const line = part(button("", () => app.pick(kind, item, about.start), { className: "caption-line" }), "line");
    line.append(make("small", { textContent: about.text }), make("span", { textContent: kind === "caption" ? item.text.trim() || "Empty text" : names[kind](item) }));
    row.append(line, remove);
    return row;
  }
  remove.textContent = "Remove";
  row.append(...details().flat().filter(Boolean), make("div", { className: "row-end" }, small("Copy", () => app.copy(), "copy"), remove));
  return row;
}
const spanText = ({ start, end }) => clock(start) + " to " + clock(end);

const textOptions = { size: ["Size", { small: "Small", medium: "Medium", large: "Large", huge: "Title" }], place: ["Place", { top: "Top", middle: "Middle", bottom: "Bottom", own: "Where I drag it" }],
  look: ["Style", { box: "White on a dark box", outline: "White with an outline", yellow: "Yellow with an outline", shadow: "Soft shadow" }], font: ["Letters", Object.fromEntries(Object.entries(fonts).map(([name, [text]]) => [name, text]))],
  motion: ["Appears", { none: "At once", fade: "Fade", rise: "Slide up", pop: "Pop", type: "Typed out" }] };
const textLook = [...Object.keys(textOptions), "color", "x", "y"];
app.addText = (heading) => {
  app.player.pause();
  const { clips, captions } = app.work, all = total(clips), start = Math.min(app.player.time, Math.max(0, all - 1)), next = shown(clips, captions).find(other => other.start > start + .3)?.start ?? all;
  const like = heading ? { size: "huge", place: "middle", look: "shadow", font: "serif", motion: "fade", color: "" } : captions.find(caption => caption.id === last) || captions.findLast(caption => caption.size !== "huge") || { size: "medium", place: "bottom", look: cmLayout.setting("look") };
  const caption = { font: "plain", motion: "none", color: "", x: .5, y: .5, id: uid(), text: "", ...Object.fromEntries(textLook.filter(name => name in like).map(name => [name, like[name]])) };
  app.change(() => { setTimes(clips, caption, start, Math.min(start + 3, next)); captions.push(caption); });
  app.picked = { caption: caption.id };
  if (!heading) last = caption.id;
  tab = "caption";
  app.refresh(start);
  panel.querySelector(".picked textarea").focus();
};
function textPanel() {
  const { clips, captions } = app.work, spots = shown(clips, captions), hidden = captions.filter(caption => !spots.some(spot => spot.caption === caption));
  const list = make("ol", { id: "captions" }, ...[...spots, ...hidden.map(caption => ({ caption }))].map(({ caption, start, end }) => {
    const out = start === undefined;
    return itemRow("caption", caption, { start, text: out ? "Cut out" : spanText({ start, end }) }, app.picked?.caption === caption.id, () => {
      if (caption.size !== "huge") last = caption.id;
      const text = part(make("textarea", { value: caption.text, rows: 2, maxLength: 500, placeholder: "Type the text", ariaLabel: "Text" }), "text");
      text.oninput = () => {
        // One undo step for each time the box is typed in.
        app.edit("text " + caption.id, () => { caption.text = text.value; });
        const label = byId("bars").querySelector(".picked span");
        if (label) label.textContent = names.caption(caption);
        byId("save-captions").hidden = !captions.some(other => other.text.trim());
        app.paint();
      };
      text.onblur = () => app.settle();
      const color = part(make("input", { type: "color", value: caption.color || (caption.look === "yellow" ? "#ffe14d" : "#ffffff") }), "color");
      color.oninput = () => { app.edit("color " + caption.id, () => { caption.color = color.value; }); app.paint(); };
      color.onchange = () => { app.settle(); app.refresh(); };
      const alike = captions.every(other => textLook.every(name => ["x", "y"].includes(name) || (other[name] || "") === (caption[name] || "")));
      return [text, out ? make("p", { textContent: "The part of the video with this text was cut out, so it doesn’t show." }) : times("caption", caption, start, end, "Text"),
        make("div", { className: "options" }, ...Object.entries(textOptions).map(([name, [label, choices]]) => choose(name, label, choices, caption[name] || Object.keys(choices)[0], value => { caption[name] = value; if (name === "look") caption.color = ""; })), field("Color", color)),
        alike ? null : small("Use this look for all", () => change(() => { for (const other of captions) for (const name of textLook) other[name] = caption[name]; }), "all")];
    });
  }));
  return [make("div", { className: "adds" }, button("+ Caption", () => app.addText(), { id: "add-caption" }), button("+ Title", () => app.addText(true), { id: "add-title" }), button("Open captions", () => app.choose("captions"), { id: "open-captions", title: "Add captions from an .srt or .vtt file" })),
    captions.length ? list : make("p", { textContent: "Move to the moment you want, then add a caption or a title. Drag it on the picture to put it anywhere." })];
}

function soundPanel() {
  const { clips, sounds } = app.work;
  return [make("div", { className: "adds" }, button("+ Music or sound", () => app.choose("sound"), { id: "add-sound" }), button("Record your voice", () => app.speak(), { id: "add-voice", hidden: !app.canSpeak })),
    sounds.length ? make("ol", { id: "sounds" }, ...sounds.map(sound => {
      const span = soundSpan(clips, sound);
      return itemRow("sound", sound, { start: span.start, text: spanText(span) }, app.picked?.sound === sound.id, () => [make("strong", { className: "name", textContent: names.sound(sound) }), times("sound", sound, span.start, span.end, "A sound"), volume(sound), fading(sound),
        tick("duck", "Quieter while someone talks", sound.duck, value => { sound.duck = value; }), tick("loop", "Repeat until the video ends", sound.loop, value => { sound.loop = value; })]);
    })) : make("p", { textContent: "Music and voices play along with the video. They start at the moment shown." })];
}

const corners = { "": "Where I drag it", "0 0": "Top left", "1 0": "Top right", "0 1": "Bottom left", "1 1": "Bottom right", ".5 .5": "Middle", full: "Whole frame" };
function putLayer(layer, value) {
  if (!value) return;
  const { width, height } = app.frame(), tall = layer.source ? layer.round ? width / height : layer.source.height / layer.source.width * width / height : 0;
  if (value === "full") return Object.assign(layer, { x: .5, y: .5, round: false, size: layer.source ? Math.max(1, 1 / (layer.source.height / layer.source.width * width / height)) : 1, tall: 1 });
  const [x, y] = value.split(" ").map(Number), h = layer.source ? layer.size * tall : layer.tall, edge = .03;
  Object.assign(layer, { x: x === .5 ? .5 : x ? 1 - edge - layer.size / 2 : edge + layer.size / 2, y: y === .5 ? .5 : y ? 1 - edge * width / height - h / 2 : edge * width / height + h / 2 });
}
app.putLayer = putLayer;
function layerPanel() {
  const { clips, layers } = app.work;
  return [make("div", { className: "adds" }, button("+ Picture or video", () => app.choose("layer"), { id: "add-layer" }), ...Object.entries(marks).map(([kind, text]) => button(text, () => app.addMark(kind), { className: "small", id: "add-" + kind }))),
    layers.length ? make("ol", { id: "layers" }, ...layers.map((layer, at) => {
      const span = layerSpan(clips, layer), { source } = layer, set = task => change(task);
      return itemRow("layer", layer, { start: span.start, text: spanText(span) }, app.picked?.layer === layer.id, () => {
        const nodes = [make("strong", { className: "name", textContent: names.layer(layer) }), times("layer", layer, span.start, span.end, "An overlay")];
        if (layer.kind === "blur") nodes.push(make("p", { textContent: "Drag it over what should stay private. It stays in place, so check the whole time it shows." }));
        if (layer.kind !== "spot" && layer.kind !== "blur") nodes.push(choose("place", "Place", corners, "", value => putLayer(layer, value)));
        nodes.push(slider("size", layer.source || layer.kind === "arrow" ? "Size" : "Width", layer.size, [.03, 1.5, .01], percent, value => { layer.size = value; }));
        if (!source && layer.kind !== "arrow") nodes.push(slider("tall", "Height", layer.tall, [.03, 1.5, .01], percent, value => { layer.tall = value; }));
        if (layer.kind === "arrow") nodes.push(slider("angle", "Direction", layer.angle, [0, 360, 5], value => Math.round(value) + "°", value => { layer.angle = value; }));
        if (["arrow", "box"].includes(layer.kind)) {
          const color = part(make("input", { type: "color", value: layer.color }), "color");
          color.oninput = () => { app.edit("color " + layer.id, () => { layer.color = color.value; }); app.paint(); };
          color.onchange = () => { app.settle(); app.refresh(); };
          nodes.push(field("Color", color));
        }
        if (layer.kind !== "blur") nodes.push(slider("seen", "See-through", 1 - layer.seen, [0, .95, .05], percent, value => { layer.seen = 1 - value; }), tick("soft", "Fade in and out", layer.soft, value => { layer.soft = value; }));
        if (source) {
          nodes.push(tick("round", "Round", layer.round, value => { layer.round = value; }), tick("flip", "Flip", layer.flip, value => { layer.flip = value; }));
          const key = [tick("key", "Take out a colored background", Boolean(layer.key), value => { layer.key = value ? { color: "#00b140", reach: .35 } : null; })];
          if (layer.key) {
            const color = part(make("input", { type: "color", value: layer.key.color }), "key-color");
            color.onchange = () => set(() => { layer.key = { ...layer.key, color: color.value }; });
            key.push(field("The color to take out", color), small("Use the color in its corner", () => app.cornerColor(layer), "key-corner"), slider("reach", "How much", layer.key.reach, [.05, 1, .05], percent, value => { layer.key = { ...layer.key, reach: value }; }));
          }
          nodes.push(group("green", "Green screen", key), colors(layer));
          if (source.audio) nodes.push(group("layer-sound", "Sound", tick("muted", "Mute", layer.muted, value => { layer.muted = value; }), volume(layer), fading(layer)));
        }
        if (layers.length > 1) nodes.push(make("div", { className: "row" }, small("Bring forward", () => set(() => { layers.splice(at, 1); layers.splice(at + 1, 0, layer); }), "front", { disabled: at === layers.length - 1 }), small("Send back", () => set(() => { layers.splice(at, 1); layers.splice(at - 1, 0, layer); }), "back", { disabled: !at })));
        return nodes;
      });
    })) : make("p", { textContent: "Put a logo, a photo or another video on top, point something out, or blur something private. Drag it on the picture to place it." })];
}

function framePanel() {
  const { work } = app, { frame } = work, set = values => { work.frame = { ...work.frame, ...values }; };
  const color = part(make("input", { type: "color", value: frame.color }), "frame-color");
  color.oninput = () => { app.edit("frame color", () => set({ color: color.value })); app.paint(); };
  color.onchange = () => { app.settle(); app.refresh(); };
  const notes = { first: "Like the first clip", "16:9": "Wide 16:9", "9:16": "Tall 9:16", "1:1": "Square", "4:5": "Portrait 4:5", "4:3": "Classic 4:3", "21:9": "Cinema 21:9" };
  return [make("h3", { textContent: "Shape" }), chips("Shape", { first: notes.first, ...Object.fromEntries(Object.keys(shapes).map(name => [name, notes[name]])) }, frame.shape, value => set({ shape: value })), make("p", { textContent: "Wide suits YouTube and computers. Tall suits Shorts, Reels and TikTok." }),
    make("h3", { textContent: "Behind clips that don’t fill it" }), chips("Behind", { black: "Black", blur: "Blurred clip", color: "A color" }, frame.back, value => set({ back: value })), frame.back === "color" ? field("Color", color) : "",
    work.clips.length > 1 || frame.shape !== "first" ? small("Fill the frame with every clip", () => change(() => { for (const clip of work.clips) clip.fit = "cover"; }), "fill-all") : ""];
}

const panels = { clip: clipPanel, caption: textPanel, sound: soundPanel, layer: layerPanel, frame: framePanel };
export function showPanel() {
  for (const name of Object.keys(tabs)) { const node = byId("tab-" + name); node.ariaSelected = String(name === tab); node.tabIndex = name === tab ? 0 : -1; }
  panel.setAttribute("aria-labelledby", "tab-" + tab);
  // Keep the typing place and what was scrolled to when the panel is drawn again.
  const active = panel.contains(document.activeElement) ? document.activeElement : null, focus = active && [active.closest("li")?.dataset.id, active.dataset.part, active.selectionStart], top = panel.dataset.tab === tab ? panel.scrollTop : 0;
  panel.dataset.tab = tab;
  panel.replaceChildren(...panels[tab]().filter(Boolean));
  panel.scrollTop = top;
  if (focus?.[1]) {
    const node = panel.querySelector((focus[0] ? '[data-id="' + focus[0] + '"] ' : "") + '[data-part="' + focus[1] + '"]');
    node?.focus({ preventScroll: true });
    if (node?.matches("textarea, input:not([type])") && typeof focus[2] === "number") node.setSelectionRange(focus[2], focus[2]);
  }
  byId("save-captions").hidden = !shown(app.work.clips, app.work.captions).some(({ caption }) => caption.text.trim());
}
export function reveal() { panel.querySelector("li.picked")?.scrollIntoView({ block: "nearest" }); }
