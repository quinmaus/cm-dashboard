import { contrast, hexOf, mainColors, MATCHES, matching, mostColorful, pageColors, readColor, slideColors, textOn } from "./colors.js";

const MOST = 10;
const byId = id => document.getElementById(id);
const status = byId("status"), note = byId("editor-status");
const photo = byId("photo"), loupe = byId("loupe"), chooser = byId("chooser");
const name = byId("name"), base = byId("base"), count = byId("count");
const brush = photo.getContext("2d", { willReadFrequently: true });
let palettes = [];
let open;             // The palette in the editor: { id, name, colors, revision }.
let before = "";      // What was last saved, to know whether something changed.
let match = "opposite";
let saving = false;

function el(tag, text, props = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return Object.assign(node, props);
}
const button = (text, onclick, label) => {
  const control = el("button", text, { type: "button", onclick });
  if (label) control.setAttribute("aria-label", label);
  return control;
};
const strip = colors => {
  const node = el("span", "", { className: "strip" });
  node.append(...colors.map(color => { const part = el("span"); part.style.background = color; return part; }));
  return node;
};
const plural = (amount, word) => amount + " " + word + (amount === 1 ? "" : "s");
const state = () => JSON.stringify([open.name, open.colors]);
const unsaved = () => Boolean(open) && state() !== before;
const leave = () => !unsaved() || confirm("Leave without saving this palette?");

// ---- Your palettes ----

function showSaved() {
  byId("saved-note").textContent = palettes.length ? "" : "Palettes you save are listed here, and you can use them in Sites and Presentation.";
  byId("saved").replaceChildren(...palettes.map(palette => {
    const item = el("li"), control = button("", () => edit(palette), "Open " + palette.name + ", " + plural(palette.colors.length, "color"));
    control.append(strip(palette.colors), el("strong", palette.name));
    item.append(control);
    return item;
  }));
}

function showEditor(shown) {
  byId("editor").hidden = !shown;
  byId("home").hidden = shown;
  document.documentElement.toggleAttribute("data-editing", shown);
  scrollTo(0, 0);
}

function edit(palette, { from = "" } = {}) {
  open = { ...palette, colors: [...palette.colors] };
  before = palette.revision ? state() : "";
  name.value = open.name;
  note.textContent = "";
  byId("photo-card").hidden = from !== "photo";
  byId("match-card").hidden = from !== "color";
  byId("remove").hidden = !palette.revision;
  if (!document.documentElement.hasAttribute("data-editing")) history.pushState("palette", "");
  showEditor(true);
  draw();
}

function close() {
  open = undefined;
  showEditor(false);
  showSaved();
}
byId("back").onclick = () => history.back();
addEventListener("popstate", () => {
  if (!open) return;
  if (leave()) close(); else history.pushState("palette", "");
});
addEventListener("beforeunload", event => { if (unsaved()) event.preventDefault(); });

// ---- Colors ----

const has = color => open.colors.includes(color);
function draw() {
  drawColors();
  drawLooks();
}

function drawColors() {
  byId("colors").replaceChildren(...open.colors.map((color, index) => {
    const item = el("li"), place = "color " + (index + 1);
    const picker = el("input", "", { type: "color", value: color });
    const code = el("input", "", { value: color, maxLength: 24, autocomplete: "off", spellcheck: false });
    picker.setAttribute("aria-label", "Change " + place);
    code.setAttribute("aria-label", "Code of " + place);
    picker.oninput = () => { code.value = open.colors[index] = picker.value; code.removeAttribute("aria-invalid"); note.textContent = ""; drawLooks(); };
    code.oninput = () => {
      const typed = readColor(code.value);
      code.setAttribute("aria-invalid", String(!typed));
      if (typed) { picker.value = open.colors[index] = typed; drawLooks(); }
    };
    code.onblur = () => { code.value = open.colors[index]; code.removeAttribute("aria-invalid"); };
    const move = (step, text, label) => {
      const control = button(text, () => {
        const [moved] = open.colors.splice(index, 1);
        open.colors.splice(index + step, 0, moved);
        draw();
        byId("colors").children[index + step].querySelector("[data-step='" + step + "']:not(:disabled), button:not(:disabled)").focus();
      }, label + " " + place);
      control.dataset.step = step;
      control.disabled = !open.colors[index + step];
      return control;
    };
    const remove = button("×", () => {
      open.colors.splice(index, 1);
      draw();
      byId("add").focus();
    }, "Remove " + place);
    remove.disabled = open.colors.length < 3;
    item.append(picker, code, move(-1, "↑", "Move up"), move(1, "↓", "Move down"), remove);
    return item;
  }));
  byId("add").disabled = open.colors.length >= MOST;
}

function addColor(color) {
  if (has(color)) { note.textContent = "That color is already in the palette."; return; }
  if (open.colors.length >= MOST) { note.textContent = "A palette has up to " + MOST + " colors. Remove one to make room."; return; }
  open.colors.push(color);
  note.textContent = "Added " + color + ".";
  draw();
}
byId("add").onclick = () => {
  // Starts from something that isn't there yet, for the person to change.
  const options = Object.keys(MATCHES).flatMap(kind => matching(mostColorful(open.colors), kind)).filter(color => !has(color));
  addColor(options[0] || hexOf(crypto.getRandomValues(new Uint8Array(3))));
  byId("colors").lastElementChild.querySelector("input").focus();
};

function drawLooks() {
  const main = open.colors.indexOf(mostColorful(open.colors));
  const page = pageColors({ colors: open.colors, main }, "tint"), [ink, paper, one, two] = slideColors(open.colors);
  const site = el("div", "", { className: "look page" });
  site.style.cssText = "background:" + page.back + ";color:" + page.ink;
  const link = el("u", "A link"), press = el("i", "Button");
  link.style.color = page.accent;
  press.style.cssText = "background:" + page.accent + ";color:#fff";
  site.append(el("b", "Your page"), link, press);
  const slide = el("div", "", { className: "look slide" });
  slide.style.cssText = "background:" + ink + ";color:" + paper + ";--one:" + one + ";--two:" + two;
  slide.append(el("b", "Your slides"), el("span"), el("span"));
  byId("looks").replaceChildren(...[[site, "In Sites"], [slide, "In Presentation"]].map(([look, title]) => {
    const figure = el("figure");
    look.setAttribute("aria-hidden", "true");
    figure.append(look, el("figcaption", title));
    return figure;
  }));
  const pairs = open.colors.flatMap((one, index) => open.colors.slice(index + 1).map(other => [one, other, contrast(one, other)]))
    .filter(pair => pair[2] >= 4.5).sort((a, b) => b[2] - a[2]).slice(0, 12);
  byId("text-note").textContent = pairs.length ? "Text in one of these colors is readable on the other."
    : "No two of these colors differ enough for text. Add a much darker or lighter one.";
  byId("pairs").replaceChildren(...pairs.map(([one, other]) => {
    const item = el("li", "Aa");
    item.style.cssText = "background:" + one + ";color:" + other;
    item.append(el("span", " " + other + " on " + one, { className: "visually-hidden" }));
    return item;
  }));
}

name.oninput = () => { open.name = name.value; };

// ---- From a photo ----

for (let amount = 3; amount <= 8; amount++) count.append(new Option(amount));
cmLayout.follow("count", value => { count.value = value; }, { opening: true });

async function usePhoto(file) {
  if (!file || !session) return;
  const say = text => { (open ? note : status).textContent = text; };
  // Dropping a photo on an open palette would replace it, so ask first. Choosing another photo for a new one keeps its name.
  const again = open && !open.revision && !byId("photo-card").hidden;
  if (!again && !leave()) return;
  say("Opening the photo…");
  let picture;
  try { picture = await createImageBitmap(file); }
  catch { say("This photo can’t be opened. Use a JPEG, PNG or WebP photo."); return; }
  const scale = Math.min(1, 1200 / Math.max(picture.width, picture.height));
  photo.width = Math.max(1, Math.round(picture.width * scale));
  photo.height = Math.max(1, Math.round(picture.height * scale));
  brush.drawImage(picture, 0, 0, photo.width, photo.height);
  picture.close();
  const colors = find();
  status.textContent = "";
  if (colors.length < 2) { say("This photo has only one color. Choose another one."); return; }
  if (again) { open.colors = colors; note.textContent = ""; draw(); return; }
  const title = (file.name || "").replace(/\.\w+$/, "").trim();
  // Names that cameras give, such as IMG_1234, don't say anything.
  edit({ id: crypto.randomUUID(), name: /[a-z]{3}/i.test(title.replace(/^(img|dsc|pxl|image|photo|screenshot)/i, "")) ? title.slice(0, 60) : "Photo colors", colors }, { from: "photo" });
}

function find() {
  const scale = Math.min(1, 220 / Math.max(photo.width, photo.height));
  const small = el("canvas", "", { width: Math.max(1, Math.round(photo.width * scale)), height: Math.max(1, Math.round(photo.height * scale)) });
  const context = small.getContext("2d");
  context.drawImage(photo, 0, 0, small.width, small.height);
  return mainColors(context.getImageData(0, 0, small.width, small.height).data, Number(count.value));
}
byId("find").onclick = count.onchange = () => {
  open.colors = find();
  note.textContent = "Found " + plural(open.colors.length, "color") + ".";
  draw();
};
const choose = () => chooser.click();
byId("from-photo").onclick = byId("other-photo").onclick = choose;
chooser.onchange = () => { const [file] = chooser.files; chooser.value = ""; usePhoto(file); };

// The average of a small spot, because single pixels in photos are noisy.
function colorAt(event) {
  const box = photo.getBoundingClientRect();
  const x = Math.floor((event.clientX - box.left) / box.width * photo.width), y = Math.floor((event.clientY - box.top) / box.height * photo.height);
  if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) return "";
  const left = Math.max(0, x - 1), top = Math.max(0, y - 1);
  const { data } = brush.getImageData(left, top, Math.min(3, photo.width - left), Math.min(3, photo.height - top));
  const sum = [0, 0, 0];
  let seen = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 128) continue;
    seen++;
    for (let part = 0; part < 3; part++) sum[part] += data[index + part];
  }
  return seen ? hexOf(sum.map(part => part / seen)) : "";
}
function look(event) {
  const color = colorAt(event);
  loupe.hidden = !color;
  if (!color) return;
  const box = loupe.parentNode.getBoundingClientRect();
  loupe.style.left = event.clientX - box.left + "px";
  loupe.style.top = event.clientY - box.top + "px";
  loupe.style.background = color;
}
photo.onpointerdown = event => { if (event.button) return; photo.setPointerCapture(event.pointerId); look(event); };
photo.onpointermove = event => { if (event.pointerType === "mouse" || photo.hasPointerCapture(event.pointerId)) look(event); };
photo.onpointerleave = photo.onpointercancel = () => { loupe.hidden = true; };
photo.onpointerup = event => {
  if (!photo.hasPointerCapture(event.pointerId)) return;
  const color = colorAt(event);
  if (event.pointerType !== "mouse") loupe.hidden = true;
  if (color) addColor(color);
};

const files = event => [...event.dataTransfer?.items || []].some(item => item.kind === "file");
addEventListener("dragover", event => { if (session && files(event)) { event.preventDefault(); document.documentElement.toggleAttribute("data-dropping", true); } });
addEventListener("dragleave", event => { if (!event.relatedTarget) document.documentElement.removeAttribute("data-dropping"); });
addEventListener("drop", event => {
  document.documentElement.removeAttribute("data-dropping");
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  usePhoto(event.dataTransfer.files[0]);
});
addEventListener("paste", event => {
  const file = [...event.clipboardData?.files || []].find(item => item.type.startsWith("image/"));
  if (file && !document.querySelector("dialog[open]")) { event.preventDefault(); usePhoto(file); }
});

// ---- From one color ----

function drawMatches() {
  byId("matches").replaceChildren(...Object.entries(MATCHES).map(([kind, { title, about }]) => {
    const control = button("", () => useMatch(kind));
    control.setAttribute("aria-pressed", String(kind === match));
    control.append(strip(matching(base.value, kind)), el("strong", title), el("small", about));
    return control;
  }));
}
function useMatch(kind) {
  match = kind;
  open.colors = matching(base.value, kind);
  note.textContent = "";
  byId("matches").childNodes.forEach((control, index) => control.setAttribute("aria-pressed", String(Object.keys(MATCHES)[index] === kind)));
  draw();
}
base.oninput = () => { drawMatches(); useMatch(match); };
byId("from-color").onclick = () => {
  base.value = "#2f6fb2";
  match = "opposite";
  drawMatches();
  edit({ id: crypto.randomUUID(), name: "New palette", colors: matching(base.value, match) }, { from: "color" });
};

// ---- Saving and sharing ----

async function send(action, value, done) {
  if (saving) return;
  saving = true;
  const controls = [...byId("editor").querySelectorAll("button, input, select")].filter(control => !control.disabled);
  for (const control of controls) control.disabled = true;
  note.textContent = "Saving…";
  try {
    const result = await cmSession.request(action, value);
    palettes = result.palettes;
    for (const control of controls) control.disabled = false;
    done();
  } catch (error) {
    for (const control of controls) control.disabled = false;
    note.textContent = error.message;
  } finally { saving = false; }
}

byId("editor").onsubmit = event => {
  event.preventDefault();
  open.name = name.value.trim();
  const { id, colors, revision } = open;
  if (new Set(colors).size !== colors.length) { note.textContent = "Two of these colors are the same. Change or remove one."; return; }
  send("palettes-save", { id, name: open.name, colors, revision }, () => {
    open.revision = palettes.find(palette => palette.id === id).revision;
    before = state();
    name.value = open.name;
    byId("remove").hidden = false;
    note.textContent = "Saved. You can use it in Sites and Presentation now.";
  });
};
byId("remove").onclick = () => {
  if (!confirm("Delete “" + open.name + "”? Pages and slides that use its colors keep them.")) return;
  send("palettes-delete", { id: open.id, revision: open.revision }, () => { before = state(); history.back(); });
};

byId("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(open.colors.join(", ")); note.textContent = "Copied " + open.colors.join(", ") + "."; }
  catch { note.textContent = "Your browser didn’t allow copying. The codes are " + open.colors.join(", ") + "."; }
};
byId("download").onclick = async () => {
  const picture = el("canvas", "", { width: open.colors.length * 300, height: 600 });
  const context = picture.getContext("2d");
  context.font = "600 34px ui-monospace, Consolas, monospace";
  context.textAlign = "center";
  open.colors.forEach((color, index) => {
    context.fillStyle = color;
    context.fillRect(index * 300, 0, 300, 600);
    context.fillStyle = textOn(color);
    context.fillText(color, index * 300 + 150, 555);
  });
  const blob = await new Promise(resolve => picture.toBlob(resolve, "image/png"));
  const address = URL.createObjectURL(blob);
  el("a", "", { href: address, download: (open.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Palette") + ".png" }).click();
  setTimeout(() => URL.revokeObjectURL(address), 60000);
};

// ---- Signing in ----

let session;
const help = text => el("a", text, { href: "https://login.charlesmaus.com/#invite-request-card" });
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
if (history.state === "palette") history.replaceState(null, "");
cmSession.load().then(async loaded => {
  byId("sign-in").hidden = Boolean(loaded);
  if (!loaded) {
    status.append("Color palettes is invite-only. ", help("Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  ({ palettes } = await cmSession.request("palettes-list"));
  session = loaded;
  showSaved();
  byId("home").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", help("CM Apps homepage"));
  byId("sign-in").hidden = false;
});
