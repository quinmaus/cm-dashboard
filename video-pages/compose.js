// Draws one moment of the video: clips, the change between two of them, overlays and text. The page and the
// finished video use the same drawing, so what people see is what they get.
import { place, shown, layerSpan } from "./timeline.js";

const between = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = value => value * value * (3 - 2 * value);
export const shapes = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3, "21:9": 21 / 9 };
export function frameSize({ clips, frame }) {
  const { source, turn } = clips[0], [wide, tall] = turn % 180 ? [source.height, source.width] : [source.width, source.height];
  // Photos have far more detail than videos need.
  const least = source.kind === "image" ? Math.min(1080, wide, tall) : Math.min(wide, tall), ratio = shapes[frame.shape] || wide / tall;
  return ratio > 1 ? { width: least * ratio, height: least } : { width: least, height: least / ratio };
}

// ---- Colors and green screen, on the graphics chip because not every browser can filter a drawing ----

export const looks = {
  none: ["Natural", null], vivid: ["Vivid", { contrast: .15, color: .35 }], warm: ["Warm", { light: .03, warmth: .4, color: .05 }], cool: ["Cool", { contrast: .05, warmth: -.4 }],
  film: ["Film", { light: .04, contrast: -.15, color: -.25, warmth: .15, edges: .4 }], drama: ["Drama", { light: -.05, contrast: .4, color: -.2, edges: .6 }], gray: ["Black and white", { contrast: .1, color: -1 }], old: ["Old photo", { light: .02, contrast: -.05, old: 1, edges: .5 }]
};
const settings = ["light", "contrast", "color", "warmth", "edges", "old"];
const plainLook = look => !look || settings.every(name => !look[name]);
let chip;
function graphics() {
  if (chip && !chip.gl.isContextLost()) return chip;
  if (chip === null) return null;
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return chip = null;
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, "attribute vec2 at; varying vec2 uv; void main() { uv = vec2(at.x * .5 + .5, .5 - at.y * .5); gl_Position = vec4(at, 0., 1.); }"],
    [gl.FRAGMENT_SHADER, `precision highp float; varying vec2 uv; uniform sampler2D picture; uniform float light, contrast, color, warmth, edges, old, reach; uniform vec3 screen;
      vec2 tone(vec3 c) { return vec2(-.1687 * c.r - .3313 * c.g + .5 * c.b, .5 * c.r - .4187 * c.g - .0813 * c.b); }
      void main() {
        vec4 found = texture2D(picture, uv); vec3 c = found.a > 0. ? found.rgb / found.a : vec3(0.); float seen = found.a;
        if (reach > 0.) {
          float away = distance(tone(c), tone(screen)); seen *= smoothstep(reach, reach + .1, away);
          float most = max(c.r, c.b); if (screen.g > max(screen.r, screen.b)) c.g = min(c.g, most); else if (screen.b > max(screen.r, screen.g)) c.b = min(c.b, max(c.r, c.g));
        }
        c += vec3(warmth * .12, warmth * .02, -warmth * .12); c += light * .5;
        c = (c - .5) * (1. + contrast) + .5; float gray = dot(c, vec3(.299, .587, .114)); c = mix(vec3(gray), c, 1. + color);
        c = mix(c, vec3(gray * 1.07 + .06, gray * .95 + .02, gray * .76), old);
        vec2 off = uv - .5; c *= 1. - edges * smoothstep(.12, .6, dot(off, off) * 1.3);
        gl_FragColor = vec4(clamp(c, 0., 1.) * seen, seen);
      }`]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { if (gl.isContextLost()) return null; console.warn(gl.getProgramInfoLog(program)); return chip = null; }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, "at"); gl.vertexAttribPointer(gl.getAttribLocation(program, "at"), 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  return chip = { canvas, gl, spots: Object.fromEntries([...settings, "reach", "screen"].map(name => [name, gl.getUniformLocation(program, name)])) };
}
const scratch = {};
function sheet(name, width, height) {
  const canvas = scratch[name] ||= document.createElement("canvas"), wide = Math.max(1, Math.round(width)), tall = Math.max(1, Math.round(height));
  if (canvas.width !== wide || canvas.height !== tall) Object.assign(canvas, { width: wide, height: tall });
  const context = canvas.getContext("2d");
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.clearRect(0, 0, wide, tall);
  return { canvas, context };
}
export const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
// The same frame with its colors changed, no bigger than it will be drawn.
function colored(frame, look, key, width, height) {
  if (plainLook(look) && !key) return frame;
  const tools = graphics();
  if (!tools) return frame;
  const scale = Math.min(1, Math.max(width / frame.width, height / frame.height)), { canvas: flat, context } = sheet("flat", frame.width * scale, frame.height * scale), { canvas, gl, spots } = tools;
  frame.draw(context, 0, 0, frame.width, frame.height, 0, 0, flat.width, flat.height);
  if (canvas.width !== flat.width || canvas.height !== flat.height) Object.assign(canvas, { width: flat.width, height: flat.height });
  gl.viewport(0, 0, flat.width, flat.height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flat);
  for (const name of settings) gl.uniform1f(spots[name], look?.[name] || 0);
  gl.uniform1f(spots.reach, key ? .04 + key.reach * .4 : 0);
  gl.uniform3fv(spots.screen, rgb(key?.color || "#00ff00"));
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return pictureFrame(canvas);
}
export const pictureFrame = (image, width = image.width, height = image.height) => ({ width, height, draw: (context, ...spot) => context.drawImage(image, ...spot) });

// ---- Clips ----

function backdrop(context, width, height, { back, color }, frame) {
  context.fillStyle = back === "color" ? color : "#000";
  context.fillRect(0, 0, width, height);
  if (back !== "blur" || !frame) return;
  // Drawn very small and stretched again, which blurs it in every browser.
  const { canvas, context: small } = sheet("small", 40 * Math.min(1, width / height), 40 * Math.min(1, height / width)), scale = Math.max(canvas.width / frame.width, canvas.height / frame.height);
  small.imageSmoothingQuality = "high";
  const [wide, tall] = [canvas.width / scale, canvas.height / scale];
  frame.draw(small, (frame.width - wide) / 2, (frame.height - tall) / 2, wide, tall, 0, 0, canvas.width, canvas.height);
  context.save();
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, .5, .5, canvas.width - 1, canvas.height - 1, 0, 0, width, height);
  context.fillStyle = "#0005";
  context.fillRect(0, 0, width, height);
  context.restore();
}
function drawClip(context, width, height, project, { clip, from, to }, frame, time) {
  if (!frame) return backdrop(context, width, height, project.frame);
  const turned = clip.turn % 180 !== 0, [wide, tall] = turned ? [frame.height, frame.width] : [frame.width, frame.height];
  const through = between((time - from) / (to - from), 0, 1), moving = { in: [1 + .18 * through, 0], out: [1.18 - .18 * through, 0], left: [1.18, 1 - 2 * through], right: [1.18, 2 * through - 1] }[clip.motion] || [1, 0];
  const scale = Math[clip.fit === "cover" ? "max" : "min"](width / wide, height / tall) * clip.zoom * moving[0], [w0, h0] = [wide * scale, tall * scale];
  // Sizes are whole dots, so a clip that fits can miss an edge by less than one. It is stretched over it.
  const dw = Math.abs(w0 - width) < 1.5 ? width : w0, dh = Math.abs(h0 - height) < 1.5 ? height : h0, picture = colored(frame, clip.look, null, turned ? dh : dw, turned ? dw : dh);
  if (dw < width - .5 || dh < height - .5) backdrop(context, width, height, project.frame, frame);
  context.save();
  context.translate(width / 2 + between(clip.x + moving[1], -1, 1) * Math.abs(dw - width) / 2, height / 2 + clip.y * Math.abs(dh - height) / 2);
  if (clip.flip) context.scale(-1, 1);
  context.rotate(clip.turn * Math.PI / 180);
  const [w, h] = turned ? [dh, dw] : [dw, dh];
  picture.draw(context, 0, 0, picture.width, picture.height, -w / 2, -h / 2, w, h);
  context.restore();
}

export const changes = { fade: "Fade", black: "Through black", white: "Through white", slide: "Slide", cover: "Slide over", wipe: "Wipe", circle: "Circle", zoom: "Zoom" };
function between2(context, width, height, kind, part, first, second) {
  const soft = smooth(part), { canvas, context: other } = sheet("other", width, height);
  if (kind === "black" || kind === "white") {
    (part < .5 ? first : second)(context);
    context.save();
    context.globalAlpha = 1 - Math.abs(part * 2 - 1);
    context.fillStyle = kind;
    context.fillRect(0, 0, width, height);
    context.restore();
    return;
  }
  second(other);
  if (kind === "slide") {
    const old = sheet("old", width, height), x = Math.round(width * soft);
    first(old.context);
    context.drawImage(old.canvas, -x, 0);
    context.drawImage(canvas, width - x, 0);
    return;
  }
  first(context);
  context.save();
  if (kind === "cover") context.translate(width * (1 - soft), 0);
  else if (kind === "wipe") { context.beginPath(); context.rect(0, 0, width * soft, height); context.clip(); }
  else if (kind === "circle") { context.beginPath(); context.arc(width / 2, height / 2, Math.hypot(width, height) / 2 * soft, 0, Math.PI * 2); context.clip(); }
  else {
    context.globalAlpha = soft;
    if (kind === "zoom") { const scale = 1.35 - .35 * soft; context.translate(width / 2, height / 2); context.scale(scale, scale); context.translate(-width / 2, -height / 2); }
  }
  context.drawImage(canvas, 0, 0);
  context.restore();
}

// ---- Overlays ----

// How big an overlay is. Pictures keep their shape, and marks have a height of their own.
export function layerBox(layer, width, height) {
  const w = layer.size * width, h = layer.source ? (layer.round ? w : w * layer.source.height / layer.source.width) : layer.kind === "arrow" ? w * .4 : layer.tall * height;
  return { x: layer.x * width - w / 2, y: layer.y * height - h / 2, w, h };
}
function drawLayer(context, width, height, layer, frame, time, span) {
  const { x, y, w, h } = layerBox(layer, width, height), quick = Math.min(.3, (span.end - span.start) / 3);
  const soft = layer.soft ? between(Math.min((time - span.start) / quick, (span.end - time) / quick), 0, 1) : 1;
  if (layer.source && !frame) return;
  context.save();
  context.globalAlpha = (layer.seen ?? 1) * soft;
  if (layer.source) {
    if (layer.round) { context.beginPath(); context.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2); context.clip(); }
    const side = Math.min(frame.width, frame.height), [sw, sh] = layer.round ? [side, side] : [frame.width, frame.height], full = colored(frame, layer.look, layer.key, w * frame.width / sw, h * frame.height / sh), k = full.width / frame.width;
    if (layer.flip) { context.translate(2 * x + w, 0); context.scale(-1, 1); }
    full.draw(context, (frame.width - sw) / 2 * k, (frame.height - sh) / 2 * k, sw * k, sh * k, x, y, w, h);
  } else if (layer.kind === "blur") {
    const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y)), right = Math.min(width, Math.ceil(x + w)), bottom = Math.min(height, Math.ceil(y + h));
    if (right > left && bottom > top) {
      // Few enough dots that nothing under them can be read. Halved step by step, so every dot is a true average.
      const block = Math.max(width, height) / 45, goal = [Math.max(2, Math.round((right - left) / block)), Math.max(2, Math.round((bottom - top) / block))];
      let from = context.canvas, area = [left, top, right - left, bottom - top], turn = 0;
      while (true) {
        const next = [Math.max(goal[0], Math.ceil(area[2] / 2)), Math.max(goal[1], Math.ceil(area[3] / 2))], { canvas, context: small } = sheet("blur" + turn++, ...next);
        small.imageSmoothingQuality = "high";
        small.drawImage(from, ...area, 0, 0, ...next);
        [from, area] = [canvas, [0, 0, ...next]];
        if (next[0] === goal[0] && next[1] === goal[1]) break;
      }
      context.globalAlpha = 1;
      context.drawImage(from, .5, .5, area[2] - 1, area[3] - 1, left, top, right - left, bottom - top);
    }
  } else if (layer.kind === "spot") {
    context.fillStyle = "#000a";
    context.beginPath();
    context.rect(0, 0, width, height);
    context.roundRect(x, y, w, h, Math.min(w, h) * .12);
    context.fill("evenodd");
  } else {
    const thick = Math.max(2, Math.min(width, height) * .009);
    Object.assign(context, { strokeStyle: layer.color, fillStyle: layer.color, lineWidth: thick, lineJoin: "round", lineCap: "round" });
    context.shadowColor = "#0008"; context.shadowBlur = thick;
    if (layer.kind === "box") { context.beginPath(); context.roundRect(x, y, w, h, thick * 1.5); context.stroke(); }
    else {
      context.translate(x + w / 2, y + h / 2);
      context.rotate((layer.angle || 0) * Math.PI / 180);
      const head = Math.min(w * .42, h * 1.1), neck = w / 2 - head * .8;
      context.beginPath();
      context.moveTo(-w / 2, -thick * .4); context.lineTo(neck, -h * .16); context.lineTo(w / 2 - head, -h / 2); context.lineTo(w / 2, 0); context.lineTo(w / 2 - head, h / 2); context.lineTo(neck, h * .16); context.lineTo(-w / 2, thick * .4);
      context.closePath(); context.fill();
    }
  }
  context.restore();
}

// ---- Text ----

const sizes = { small: .044, medium: .06, large: .085, huge: .14 };
export const fonts = { plain: ["Plain", 'Arial, "Liberation Sans", Helvetica, sans-serif', 600], serif: ["Book", 'Georgia, "Times New Roman", serif', 700], heavy: ["Heavy", 'Impact, "Arial Black", "Haettenschweiler", sans-serif', 400], round: ["Friendly", '"Trebuchet MS", Verdana, sans-serif', 700], code: ["Typewriter", '"Courier New", Courier, monospace', 700], hand: ["Handwriting", '"Segoe Script", "Bradley Hand", "Snell Roundhand", cursive', 700] };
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
// Returns where each one was drawn, so that it can be picked up and moved.
function drawText(context, width, height, list, time) {
  const base = Math.min(height, width * .8), gap = base * .05, drawn = [];
  const blocks = list.filter(({ caption }) => caption.text.trim()).map(spot => {
    const { caption } = spot, size = Math.max(6, base * sizes[caption.size]), [, family, weight] = fonts[caption.font] || fonts.plain;
    context.font = weight + " " + size + "px " + family;
    const lines = wrap(context, caption.text.trim(), width * .88);
    return { ...spot, size, lines, font: context.font, line: size * 1.25, height: lines.length * size * 1.25 };
  });
  const one = (block, y, center = width / 2) => {
    const { caption, size, lines, font, line, start, end } = block, since = time - start, left = end - time, quick = Math.min(.35, (end - start) / 3), part = between(since / quick, 0, 1);
    context.save();
    context.font = font;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.lineJoin = "round";
    const widest = Math.max(...lines.map(text => context.measureText(text).width)) + size * .7;
    drawn.push({ caption, x: center - widest / 2, y, w: widest, h: block.height });
    if (["fade", "rise", "pop"].includes(caption.motion)) context.globalAlpha = Math.min(smooth(part), between(left / quick, 0, 1));
    if (caption.motion === "rise") context.translate(0, (1 - smooth(part)) * size * 1.2);
    if (caption.motion === "pop") { const grow = part < 1 ? 1 + 1.7 * (part - 1) ** 3 + .7 * (part - 1) ** 2 : 1; context.translate(center, y + block.height / 2); context.scale(Math.max(.01, grow), Math.max(.01, grow)); context.translate(-center, -y - block.height / 2); }
    let letters = caption.motion === "type" ? Math.floor(since * Math.max(18, lines.join("").length / Math.max(.3, (end - start) * .7))) + 1 : Infinity;
    lines.forEach((full, at) => {
      const text = full.slice(0, Math.max(0, letters)), top = y + at * line, baseline = top + line / 2 + size * .35, whole = context.measureText(full).width;
      letters -= full.length;
      if (!text) return;
      // Typed letters stay put while the rest arrive.
      const x = text === full ? center : center - whole / 2 + context.measureText(text).width / 2;
      if (caption.look === "box") {
        const wide = context.measureText(text).width + size * .7;
        context.fillStyle = "#000b";
        context.fillRect(x - wide / 2, top, wide, line + (at < lines.length - 1 && lines[at + 1] ? 0 : size * .04));
      } else if (caption.look === "shadow") { context.shadowColor = "#000c"; context.shadowBlur = size * .25; context.shadowOffsetY = size * .05; }
      else {
        context.strokeStyle = "#000";
        context.lineWidth = size * .18;
        context.strokeText(text, x, baseline);
      }
      context.fillStyle = caption.color || (caption.look === "yellow" ? "#ffe14d" : "#fff");
      context.fillText(text, x, baseline);
    });
    context.restore();
  };
  for (const spot of ["top", "middle", "bottom"]) {
    const group = blocks.filter(({ caption }) => caption.place === spot), tall = group.reduce((sum, block) => sum + block.height + gap * .4, -gap * .4);
    let y = spot === "top" ? gap : spot === "middle" ? (height - tall) / 2 : height - gap - tall;
    for (const block of group) { one(block, y); y += block.height + gap * .4; }
  }
  for (const block of blocks) if (block.caption.place === "own") one(block, block.caption.y * height - block.height / 2, block.caption.x * width);
  return drawn;
}

// ---- The whole moment ----

// `frameOf` gives the picture of a clip or an overlay at this moment: { width, height, draw }.
export function compose(context, width, height, project, time, frameOf) {
  const spots = place(project.clips), now = spots.filter(({ from, to }) => time >= from - .0005 && time < to - .0005), [first, second] = now.length ? now : [spots.at(-1)];
  const scene = spot => target => drawClip(target, width, height, project, spot, frameOf(spot.clip), time);
  context.save();
  if (second) between2(context, width, height, second.clip.enter.kind, between((time - second.from) / second.enter, 0, 1), scene(first), scene(second));
  else scene(first)(context);
  context.restore();
  const drawn = [];
  for (const layer of project.layers) {
    const span = layerSpan(project.clips, layer);
    if (time < span.start - .0005 || time >= span.end - .0005) continue;
    drawLayer(context, width, height, layer, layer.source && frameOf(layer), time, span);
    drawn.push({ layer, ...layerBox(layer, width, height) });
  }
  return [...drawn, ...drawText(context, width, height, shown(project.clips, project.captions).filter(({ start, end }) => time >= start - .0005 && time < end - .0005), time)];
}
// Says what is showing, and is the same for two moments that look the same.
export function sameness(project, time, frameId) {
  const parts = [];
  for (const { clip, from, to, enter } of place(project.clips)) if (time >= from - .0005 && time < to - .0005) parts.push(clip.id, frameId(clip), clip.motion !== "none" || (enter && time < from + enter) ? time : "");
  for (const layer of project.layers) {
    const { start, end } = layerSpan(project.clips, layer);
    if (time >= start - .0005 && time < end - .0005) parts.push(layer.id, layer.source ? frameId(layer) : "", layer.soft && (time < start + .35 || time > end - .35) ? time : "");
  }
  for (const { caption, start, end } of shown(project.clips, project.captions)) if (time >= start - .0005 && time < end - .0005) parts.push(caption.id, caption.motion === "type" || (caption.motion && caption.motion !== "none" && (time < start + .4 || time > end - .4)) ? time : "");
  return parts.join("|");
}

