// How an edited photo is described, and how it is drawn. The photo itself never changes: every edit is kept
// as a number, and the preview and the saved picture are drawn by the same code.
//
// An edit is { turn, flip, angle, crop, look, adjust, mask, background, texts }. Positions are in "frame" pixels:
// the photo's own pixels after quarter turns and flipping, before it is straightened.

export const LONGEST = 4096;
export function canvasOf(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}
export const inside = ({ width, height }, longest) => { const scale = Math.min(1, longest / Math.max(width, height)); return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }; };

// ---- Shape ----

export const frame = ({ width, height }, { turn }) => turn % 2 ? { width: height, height: width } : { width, height };
export const fresh = photo => ({ turn: 0, flip: false, angle: 0, crop: { x: 0, y: 0, width: photo.width, height: photo.height }, look: "none", adjust: {}, mask: null, background: { kind: "none", color: "#ffffff" }, texts: [] });

const radians = Math.PI / 180;
function fits(photo, edit, { x, y, width, height }) {
  const { width: wide, height: high } = frame(photo, edit), cos = Math.cos(edit.angle * radians), sin = Math.sin(edit.angle * radians);
  return [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].every(([across, down]) => {
    const u = across - wide / 2, v = down - high / 2;
    return Math.abs(u * cos + v * sin) <= wide / 2 + .01 && Math.abs(v * cos - u * sin) <= high / 2 + .01;
  });
}
// The furthest a change can go, from 0 (none of it) to 1 (all of it), with the crop still full of photo.
function furthest(works) {
  if (works(1)) return 1;
  let low = 0, high = 1;
  for (let step = 0; step < 24; step++) { const middle = (low + high) / 2; if (works(middle)) low = middle; else high = middle; }
  return low;
}
// Shrinks a crop until the straightened photo fills it.
export function fitCrop(photo, edit, wish) {
  if (fits(photo, edit, wish)) return wish;
  const { width, height } = frame(photo, edit), middle = { x: wish.x + wish.width / 2, y: wish.y + wish.height / 2 };
  const about = keep => share => { const across = keep ? middle.x : width / 2 + (middle.x - width / 2) * share, down = keep ? middle.y : height / 2 + (middle.y - height / 2) * share;
    return { x: across - wish.width * share / 2, y: down - wish.height * share / 2, width: wish.width * share, height: wish.height * share }; };
  // Either around its own middle or toward the photo's middle, whichever keeps more.
  const [own, center] = [about(true), about(false)].map(at => { const share = furthest(value => value > 0 && fits(photo, edit, at(value))); return { share, crop: at(share) }; });
  return own.share >= center.share ? own.crop : center.crop;
}
const between = (from, to, share) => Object.fromEntries(["x", "y", "width", "height"].map(name => [name, from[name] + (to[name] - from[name]) * share]));
// Goes from one good crop toward another as far as the photo reaches. Without a set shape, each side goes as far as it can by itself.
export function reachCrop(photo, edit, from, to, together) {
  const go = (start, end) => between(start, end, furthest(share => fits(photo, edit, between(start, end, share))));
  if (together) return go(from, to);
  const across = go(from, { ...from, x: to.x, width: to.width });
  return go(across, { ...across, y: to.y, height: to.height });
}
// The biggest crop of a shape (width ÷ height) around the middle of the one there is now.
export function shapeCrop(photo, edit, shape) {
  const { crop } = edit, all = frame(photo, edit), area = Math.max(crop.width, crop.height * shape), width = Math.min(area, all.width, all.height * shape), height = width / shape;
  const x = Math.min(Math.max(0, crop.x + crop.width / 2 - width / 2), all.width - width), y = Math.min(Math.max(0, crop.y + crop.height / 2 - height / 2), all.height - height);
  return fitCrop(photo, edit, { x, y, width, height });
}
export function turnRight(photo, edit) {
  const { height } = frame(photo, edit), { crop } = edit;
  edit.crop = { x: height - crop.y - crop.height, y: crop.x, width: crop.height, height: crop.width };
  edit.texts = edit.texts.map(text => ({ ...text, x: height - text.y, y: text.x }));
  edit.turn = (edit.turn + (edit.flip ? 3 : 1)) % 4;
}
export function flipOver(photo, edit) {
  const { width } = frame(photo, edit);
  edit.crop = { ...edit.crop, x: width - edit.crop.x - edit.crop.width };
  edit.texts = edit.texts.map(text => ({ ...text, x: width - text.x }));
  edit.flip = !edit.flip;
  edit.angle = -edit.angle;
}
// From the photo's own pixels to frame pixels.
export function placing(photo, edit) {
  const { width, height } = frame(photo, edit);
  return new DOMMatrix().translate(width / 2, height / 2).rotate(edit.angle).scale(edit.flip ? -1 : 1, 1).rotate(edit.turn * 90).translate(-photo.width / 2, -photo.height / 2);
}

// ---- Light and color ----

export const sliders = { brightness: "Brightness", contrast: "Contrast", highlights: "Highlights", shadows: "Shadows", warmth: "Warmth", color: "Color", sharpness: "Sharpness" };
// Each look is a few slider values, plus black and white, brown and faded, which have no slider.
export const looks = {
  none: ["Original", {}],
  vivid: ["Vivid", { contrast: 18, color: 40, sharpness: 15 }],
  warm: ["Warm", { warmth: 42, brightness: 5, color: 8 }],
  cool: ["Cool", { warmth: -42, contrast: 6 }],
  soft: ["Soft", { contrast: -18, brightness: 8, color: -14, fade: 35 }],
  mono: ["Black and white", { mono: 100, contrast: 8 }],
  strong: ["Dark mono", { mono: 100, contrast: 40, brightness: -5, shadows: -20 }],
  brown: ["Old photo", { mono: 100, brown: 100, fade: 45, contrast: -6 }]
};
const names = [...Object.keys(sliders), "mono", "brown", "fade"];
export function amounts({ look, adjust }) {
  const from = looks[look]?.[1] || {};
  return Object.fromEntries(names.map(name => [name, Math.max(-100, Math.min(100, (from[name] || 0) + (adjust[name] || 0))) / 100]));
}
const vertex = "attribute vec2 at; varying vec2 spot; void main() { spot = vec2(at.x, 1. - at.y); gl_Position = vec4(at * 2. - 1., 0., 1.); }";
const fragment = `precision highp float;
varying vec2 spot;
uniform sampler2D photo;
uniform vec2 near;
uniform float brightness, contrast, highlights, shadows, warmth, color, sharpness, mono, brown, fade;
const vec3 light = vec3(.299, .587, .114);
void main() {
  vec4 here = texture2D(photo, spot);
  vec3 c = here.rgb;
  if (sharpness != 0.) {
    vec3 around = vec3(0.);
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) around += texture2D(photo, spot + near * vec2(x, y)).rgb;
    c = clamp(c + (c - around / 9.) * (sharpness > 0. ? sharpness * 2.2 : sharpness), 0., 1.);
  }
  c = pow(c, vec3(exp2(-brightness * 1.1)));
  float level = dot(c, light);
  c += shadows * .3 * (1. - smoothstep(0., .6, level)) * (shadows > 0. ? sqrt(max(level, .0001)) * 1.2 : level) * 1.4;
  c += highlights * .42 * smoothstep(.4, 1., level) * (highlights > 0. ? 1. - level * .6 : 1.);
  c = clamp(c, 0., 1.);
  c.r *= 1. + warmth * .16; c.g *= 1. + warmth * .02; c.b *= 1. - warmth * .22;
  c = (c - .5) * (contrast > 0. ? 1. + contrast * .85 : 1. + contrast * .7) + .5;
  level = dot(c, light);
  c = mix(vec3(level), c, (1. + color * (color > 0. ? 1.2 : 1.)) * (1. - mono));
  c = mix(c, vec3(level) * vec3(1.08, .93, .72) + vec3(.03, .01, 0.), brown);
  c = mix(c, c * .78 + .13, fade);
  c = clamp(c, 0., 1.);
  gl_FragColor = vec4(c * here.a, here.a);
}`;

let engine;
function start() {
  const canvas = canvasOf(1, 1), gl = canvas.getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: false, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(program)); return null; }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "at");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  const spots = Object.fromEntries([...names, "near"].map(name => [name, gl.getUniformLocation(program, name)]));
  canvas.addEventListener("webglcontextlost", () => { engine = null; });
  return { canvas, gl, spots, limit: gl.getParameter(gl.MAX_TEXTURE_SIZE), photo: null };
}
const ready = () => engine ||= start();
export const works = () => Boolean(ready());
export const longest = () => Math.min(LONGEST, ready()?.limit || LONGEST);

// The photo with its light and color changed. What it gives is drawn over by the next call, so use it right away.
function colored(photo, values) {
  if (Object.values(values).every(value => !value)) return photo;
  const now = ready();
  if (!now || now.gl.isContextLost()) { engine = null; throw new Error("Light and color can’t be changed right now. Reload the page to try again."); }
  const { canvas, gl, spots } = now;
  if (canvas.width !== photo.width || canvas.height !== photo.height) { canvas.width = photo.width; canvas.height = photo.height; }
  gl.viewport(0, 0, photo.width, photo.height);
  if (now.photo !== photo) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
    now.photo = photo;
  }
  for (const name of names) gl.uniform1f(spots[name], values[name]);
  // Sharpening reaches the same part of the photo in the small preview as in the finished picture.
  const reach = Math.max(1, Math.max(photo.width, photo.height) / 1600);
  gl.uniform2f(spots.near, reach / photo.width, reach / photo.height);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}

// ---- The background ----

export function maskCanvas({ width, height, data }) {
  const canvas = canvasOf(width, height), context = canvas.getContext("2d", { willReadFrequently: true }), pixels = context.createImageData(width, height);
  for (let at = 0; at < data.length; at++) pixels.data[at * 4 + 3] = data[at];
  context.putImageData(pixels, 0, 0);
  return canvas;
}
export function readMask(canvas) {
  const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data, data = new Uint8Array(canvas.width * canvas.height);
  for (let at = 0; at < data.length; at++) data[at] = pixels[at * 4 + 3];
  return { width: canvas.width, height: canvas.height, data };
}
// Blurs what is behind the subject. The subject is left out first, so that its colors don't glow around it.
function blurred(photo, mask) {
  const { width, height } = inside(photo, 160), canvas = canvasOf(width, height), context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(photo, 0, 0, width, height);
  context.globalCompositeOperation = "destination-out";
  if (mask) context.drawImage(mask, 0, 0, width, height);
  const picture = context.getImageData(0, 0, width, height), { data } = picture, spots = width * height;
  let layers = [0, 1, 2, 3].map(part => { const layer = new Float32Array(spots); for (let at = 0; at < spots; at++) layer[at] = part === 3 ? data[at * 4 + 3] / 255 + .0001 : data[at * 4 + part] * (data[at * 4 + 3] / 255 + .0001); return layer; });
  const soften = (from, across, count, lines, next) => {
    const to = new Float32Array(spots), reach = 3;
    for (let line = 0; line < lines; line++) for (let at = 0; at < count; at++) {
      let sum = 0;
      for (let by = -reach; by <= reach; by++) sum += from[line * next + Math.min(count - 1, Math.max(0, at + by)) * across];
      to[line * next + at * across] = sum;
    }
    return to;
  };
  for (let pass = 0; pass < 3; pass++) layers = layers.map(layer => soften(soften(layer, 1, width, height, width), width, height, width, 1));
  for (let at = 0; at < spots; at++) { for (let part = 0; part < 3; part++) data[at * 4 + part] = layers[part][at] / layers[3][at]; data[at * 4 + 3] = 255; }
  context.globalCompositeOperation = "source-over";
  context.putImageData(picture, 0, 0);
  return canvas;
}

// ---- Words ----

export const fonts = {
  clean: ["Clean", 'system-ui, -apple-system, "Segoe UI", sans-serif', 700],
  serif: ["Classic", 'Georgia, "Times New Roman", serif', 700],
  round: ["Rounded", 'ui-rounded, "Arial Rounded MT Bold", Nunito, Quicksand, Verdana, sans-serif', 700],
  poster: ["Poster", 'Impact, "Haettenschweiler", "Arial Narrow Bold", "Anton", sans-serif', 400],
  hand: ["Handwriting", '"CM Caveat", cursive', 500],
  typed: ["Typewriter", '"Courier New", Courier, monospace', 700]
};
export const styles = { plain: "Plain", shadow: "Shadow", outline: "Outline", box: "Box" };
const dark = color => { const [red, green, blue] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)); return red * .299 + green * .587 + blue * .114 < 140; };
const fontOf = ({ font, size }) => fonts[font][2] + " " + size + "px " + fonts[font][1];
const LINE = 1.18;
const measuring = canvasOf(1, 1).getContext("2d");
export function textBox(text) {
  measuring.font = fontOf(text);
  const lines = (text.text || "Your text").split("\n"), pad = text.size * (text.style === "box" ? .32 : .12);
  return { lines, width: Math.max(text.size * .5, ...lines.map(line => measuring.measureText(line).width)) + pad * 2, height: lines.length * text.size * LINE + pad, pad };
}
export function drawText(context, text) {
  if (!text.text.trim()) return;
  const { lines, width, height, pad } = textBox(text), { size, color, style, align } = text;
  context.save();
  context.translate(text.x, text.y);
  context.rotate(text.angle * radians);
  const opposite = dark(color) ? "#ffffff" : "#000000";
  if (style === "box") {
    context.fillStyle = opposite + "cc";
    context.beginPath();
    context.roundRect(-width / 2, -height / 2, width, height, size * .18);
    context.fill();
  }
  context.font = fontOf(text);
  context.textBaseline = "middle";
  context.textAlign = align;
  context.lineJoin = "round";
  const x = { left: pad - width / 2, center: 0, right: width / 2 - pad }[align];
  lines.forEach((line, at) => {
    const y = (at - (lines.length - 1) / 2) * size * LINE;
    if (style === "outline") { context.strokeStyle = opposite; context.lineWidth = size * .16; context.strokeText(line, x, y); }
    if (style === "shadow") {
      // Shadows ignore the drawing's scale, so work it out here.
      const { a, b } = context.getTransform(), scale = Math.hypot(a, b);
      context.shadowColor = dark(color) ? "#ffffffb0" : "#000000b0";
      context.shadowBlur = size * .16 * scale;
      context.shadowOffsetY = size * .05 * scale;
    }
    context.fillStyle = color;
    context.fillText(line, x, y);
  });
  context.restore();
}

// ---- Drawing it all ----

// Draws the edited photo in frame pixels. Slow parts are kept in `memory` until they change.
// `brushed` is the mask while a brush stroke is changing it. `ghost` faintly shows what was removed.
export function drawPhoto(context, photo, full, edit, memory, { brushed, ghost } = {}) {
  if (edit.mask && memory.maskOf !== edit.mask) { memory.mask = maskCanvas(edit.mask); memory.maskOf = edit.mask; }
  const mask = brushed || edit.mask && memory.mask;
  const values = amounts(edit), key = JSON.stringify(values);
  if (memory.colorKey !== key || memory.photo !== photo) {
    const from = colored(photo, values);
    if (from === photo) memory.colored = photo;
    else {
      if (!memory.canvas || memory.canvas.width !== photo.width || memory.canvas.height !== photo.height) memory.canvas = canvasOf(photo.width, photo.height);
      const target = memory.canvas.getContext("2d");
      target.globalCompositeOperation = "copy";
      target.drawImage(from, 0, 0);
      memory.colored = memory.canvas;
    }
    Object.assign(memory, { colorKey: key, photo, cutOf: null, blurOf: null });
  }
  const { background } = edit, { width, height } = full;
  context.imageSmoothingQuality = "high";
  if (background.kind === "color") { const size = frame(full, edit), spread = size.width + size.height; context.fillStyle = background.color; context.fillRect(-spread, -spread, spread * 3, spread * 3); }
  context.save();
  const place = placing(full, edit);
  context.transform(place.a, place.b, place.c, place.d, place.e, place.f);
  if (background.kind === "blur" && mask) {
    // While the brush moves, the blur stays as it was.
    if (brushed ? !memory.blur : memory.blurOf !== edit.mask) { memory.blur = blurred(memory.colored, mask); memory.blurOf = edit.mask; }
    context.drawImage(memory.blur, 0, 0, width, height);
  }
  if (mask) {
    if (memory.cutOf !== edit.mask || brushed) {
      if (!memory.cut || memory.cut.width !== photo.width || memory.cut.height !== photo.height) memory.cut = canvasOf(photo.width, photo.height);
      const target = memory.cut.getContext("2d");
      target.globalCompositeOperation = "copy";
      target.drawImage(memory.colored, 0, 0);
      target.globalCompositeOperation = "destination-in";
      target.imageSmoothingQuality = "high";
      target.drawImage(mask, 0, 0, photo.width, photo.height);
      memory.cutOf = brushed ? null : edit.mask;
    }
    if (ghost) { context.globalAlpha = .35; context.drawImage(memory.colored, 0, 0, width, height); context.globalAlpha = 1; }
    context.drawImage(memory.cut, 0, 0, width, height);
  } else context.drawImage(memory.colored, 0, 0, width, height);
  context.restore();
}

// The finished picture, at most `most` pixels along its longer side. `photo` can be a smaller copy of the `full` one.
export function finish(photo, full, edit, { most = Infinity, solid = false, memory = {} } = {}) {
  const { crop } = edit, scale = Math.min(1, most / Math.max(crop.width, crop.height)), canvas = canvasOf(crop.width * scale, crop.height * scale), context = canvas.getContext("2d");
  if (solid) { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.scale(canvas.width / crop.width, canvas.height / crop.height);
  context.translate(-crop.x, -crop.y);
  drawPhoto(context, photo, full, edit, memory);
  for (const text of edit.texts) drawText(context, text);
  return canvas;
}
export function seeThrough(canvas) {
  const { width, height } = inside(canvas, 400), small = canvasOf(width, height), context = small.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
  return false;
}
