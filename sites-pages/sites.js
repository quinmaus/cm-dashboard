import { BACKGROUNDS, COLORS, cleanPage, drawBody, drawStyles, FONTS, imagesIn, LIMITS, safeLink, SECTIONS, SLUG } from "./page.js";
import { TEMPLATES } from "./templates.js";
import * as connection from "./google-drive.js";
import { choosePhoto } from "./photo-insert.js";
import { mostColorful } from "./colors.js";
import { setUpCodes } from "./codes.js";

const PUBLIC = "https://pages.charlesmaus.com";
const byId = id => document.getElementById(id);
const status = byId("status");
const saved = byId("saved");
const preview = byId("preview");
const sharing = byId("sharing");
const sharingForm = byId("sharing-form");
const { slug: slugField, search: searchField, access: accessField, password: passwordField, people: peopleField } = sharingForm.elements;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, handler, className) {
  const control = el("button", text, className);
  control.type = "button";
  control.onclick = handler;
  return control;
}
const friendly = time => new Date(time).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

// Pages are stored by the Worker in sites/, which checks this app's session itself.
async function api(action, value) {
  const send = async () => {
    let response;
    try {
      response = await fetch(PUBLIC + "/api", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: sessionStorage.getItem("cm-apps.session"), action, value }) });
    } catch { throw new Error("Could not reach Sites. Check your connection and try again."); }
    if (!response.ok) throw new Error("Could not reach Sites. Try again.");
    return response.json();
  };
  let reply = await send();
  if (reply.error === "Sign in again.") {
    // This renews the session when the shared sign-in is still active.
    await cmSession.request("account");
    reply = await send();
  }
  if (reply.error) throw new Error(reply.error);
  return reply;
}

// Asks for a second click instead of opening a browser popup.
function confirmFirst(control, question, run) {
  const label = control.textContent;
  const name = control.getAttribute("aria-label");
  let timer;
  const reset = () => {
    delete control.dataset.confirm;
    control.textContent = label;
    if (name) control.setAttribute("aria-label", name);
  };
  control.onclick = () => {
    if ("confirm" in control.dataset) {
      clearTimeout(timer);
      reset();
      return run();
    }
    control.dataset.confirm = "";
    control.textContent = question;
    if (name) control.setAttribute("aria-label", question + ": " + name);
    timer = setTimeout(reset, 4000);
  };
  return control;
}

async function busy(control, feedback, run) {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = "";
  try { await run(); }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}

// ---- The list of pages ----

let owner = false;

function stateOf(page) {
  if (page.blocked) return "Taken down by the owner of CM Apps";
  if (!page.live) return "Not published";
  return { link: "Published", password: "Published with a password", people: "Published for specific people" }[page.access] + (page.changed ? ", with newer changes that aren’t public yet" : "");
}
function publicLink(slug) {
  const link = el("a", "pages.charlesmaus.com/" + slug);
  link.href = PUBLIC + "/" + slug;
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}

function showPages(pages) {
  byId("pages").replaceChildren(...pages.map(page => {
    const row = el("li");
    const words = el("div");
    words.append(button(page.title, () => openPage(page.id), "sites-link"), el("p", stateOf(page) + " · Edited " + friendly(page.updated)));
    if (page.live && !page.blocked) words.append(publicLink(page.slug));
    const actions = el("div", undefined, "sites-row");
    const remove = button("Delete");
    remove.setAttribute("aria-label", "Delete " + page.title);
    confirmFirst(remove, "Click again to delete", () => busy(remove, status, async () => {
      await api("delete", { id: page.id });
      await refresh();
    }));
    const edit = button("Edit", () => openPage(page.id));
    edit.setAttribute("aria-label", "Edit " + page.title);
    actions.append(edit, remove);
    row.append(words, actions);
    return row;
  }));
  if (!pages.length) byId("pages").append(el("li", "You haven’t made any pages yet. Choose New page to start from a template."));
}

function showAll(pages) {
  byId("all").hidden = false;
  byId("all-pages").replaceChildren(...pages.map(page => {
    const row = el("li");
    const words = el("div");
    words.append(el("strong", page.title), el("p", page.email + (page.published ? " · Published " + friendly(page.published) : "") + ({ password: " · Has a password", people: " · Shared with specific people" }[page.access] || "")));
    if (page.blocked) words.append(el("p", "Taken down"));
    else if (page.slug) words.append(publicLink(page.slug));
    const change = button(page.blocked ? "Allow again" : "Take down");
    change.setAttribute("aria-label", change.textContent + ": " + page.title);
    const run = () => busy(change, status, async () => showAll((await api("all-block", { id: page.id, blocked: !page.blocked })).pages));
    if (page.blocked) change.onclick = run;
    else confirmFirst(change, "Click again to take down", run);
    row.append(words, change);
    return row;
  }));
  if (!pages.length) byId("all-pages").append(el("li", "Nobody has published a page yet."));
}

async function refresh() {
  const result = await api("list");
  owner = result.owner;
  const levels = byId("page-levels");
  levels.hidden = !result.levels.length;
  levels.querySelector("div").replaceChildren(...result.levels.map(({ level, name }) => {
    const label = el("label", " " + name, "sites-check"), box = document.createElement("input");
    box.type = "checkbox";
    box.value = level;
    label.prepend(box);
    return label;
  }));
  showPages(result.pages);
  await codes.load(result.pages, owner);
  if (owner) showAll((await api("all-list")).pages);
}

const templates = byId("templates");
byId("new").onclick = () => {
  byId("templates-status").textContent = "";
  templates.showModal();
};
byId("template-list").append(...TEMPLATES.map(template => {
  const choice = button("", () => busy(choice, byId("templates-status"), async () => {
    const id = crypto.randomUUID();
    const page = structuredClone(template.page);
    page.color ||= cmLayout.setting("color");
    const made = await api("save", { id, page: cleanPage(page) });
    templates.close();
    await openPage(made.id);
  }), "sites-template");
  choice.append(el("strong", template.title), el("span", template.about));
  return choice;
}));

// ---- The editor ----

let page;            // What the person is editing.
let info;            // Its id, address and state on the server.
let pictures = new Map();
let timer, saving, dirty = false, openSection = 0;

async function openPage(id) {
  status.textContent = "Opening…";
  try {
    const { page: draft, ...rest } = await api("get", { id });
    for (const address of pictures.values()) URL.revokeObjectURL(address);
    pictures = new Map();
    page = draft;
    info = rest;
    dirty = false;
    openSection = 0;
    status.textContent = "";
    showEditor(true);
    showState();
    drawSettings();
    drawSections();
    drawPreview(true);
    loadPictures();
    loadPalettes();
    const address = "?page=" + id;
    if (location.search !== address) history.pushState(null, "", address);
  } catch (error) {
    status.textContent = error.message;
  }
}

function showEditor(open) {
  byId("editor").hidden = !open;
  byId("library").hidden = open;
  document.documentElement.toggleAttribute("data-editing", open);
  if (open) { show("edit"); scrollTo(0, 0); }
}

async function closePage() {
  try { await save(); }
  catch (error) { saved.textContent = error.message; return false; }
  clearTimeout(timer);
  page = info = undefined;
  showEditor(false);
  await refresh().catch(error => { status.textContent = error.message; });
  return true;
}
byId("back").onclick = async event => {
  const control = event.currentTarget;
  control.disabled = true;
  if (await closePage()) history.pushState(null, "", location.pathname);
  control.disabled = false;
};
addEventListener("popstate", async () => {
  const id = new URLSearchParams(location.search).get("page");
  if (info && info.id !== id && !await closePage()) return history.pushState(null, "", "?page=" + info.id);
  if (id && info?.id !== id) openPage(id);
});
addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });

function showState() {
  byId("publish").textContent = info.live ? "Publish changes" : "Publish";
  byId("publish").disabled = info.blocked || info.live && !info.changed && !dirty;
  byId("share").hidden = !info.live && !info.blocked;
}

function changed(settings) {
  dirty = true;
  saved.textContent = "Saving…";
  drawPreview(settings);
  clearTimeout(timer);
  timer = setTimeout(() => save().catch(error => { saved.textContent = error.message; }), 900);
  showState();
}

// Saves one at a time, and again if something changed meanwhile.
async function save() {
  clearTimeout(timer);
  if (saving) {
    await saving.catch(() => {});
    return save();
  }
  if (!dirty || !page) return;
  const draft = cleanPage(page);
  dirty = false;
  saving = api("save", { id: info.id, page: draft, revision: info.revision });
  try {
    info = await saving;
    if (!dirty) saved.textContent = "Saved. " + (info.live ? "Publish to update the public page." : "Only you can see it until you publish.");
  } catch (error) {
    dirty = true;
    throw error;
  } finally { saving = undefined; }
  showState();
}

// ---- Fields ----

let nextId = 0;
function fieldFor(name, field, value, update) {
  const id = "field-" + ++nextId;
  const box = el("div", undefined, "sites-field");
  if (field.type === "image") {
    box.append(el("span", field.title, "sites-label"), imageField(field, value, update));
    return box;
  }
  const label = el("label", field.title);
  label.htmlFor = id;
  const input = el(field.long ? "textarea" : "input");
  input.id = id;
  input.maxLength = field.limit;
  input.value = value || "";
  if (field.long) input.rows = field.limit > 1000 ? 6 : 3;
  const hint = el("small", field.hint || "");
  hint.id = id + "-hint";
  if (field.hint) input.setAttribute("aria-describedby", hint.id);
  const check = () => {
    if (!field.link) return;
    const wrong = input.value.trim() && !safeLink(input.value);
    hint.textContent = wrong ? "This isn’t a link that people can open, so the button stays hidden." : field.hint;
    hint.classList.toggle("wrong", Boolean(wrong));
  };
  input.oninput = () => { check(); update(input.value); };
  check();
  box.append(label, input, hint);
  return box;
}

function selectFor(title, choices, value, update) {
  const label = el("label", title + " ");
  const select = el("select");
  select.append(...Object.entries(choices).map(([id, choice]) => new Option(choice.title || choice, id)));
  select.value = value;
  select.onchange = () => update(select.value);
  label.append(select);
  return label;
}

// Palettes from the Color palettes app. The page keeps a copy, so changing or deleting one doesn't change the page.
let palettes = [];
async function loadPalettes() {
  try { ({ palettes } = await cmSession.request("palettes-list")); }
  // Someone without Color palettes only sees the built-in colors.
  catch { return; }
  if (!page || palettes.length === 0 && !page.palette) return;
  const typing = byId("settings").contains(document.activeElement);
  if (!typing) drawSettings(); else drawColorChoices();
}
const sameColors = (one, other) => one.colors.join() === other?.colors.join();

function drawColorChoices() {
  const box = byId("color-choices");
  const label = el("label", "Color ");
  const select = el("select");
  const group = (title, choices) => {
    const options = el("optgroup");
    options.label = title;
    options.append(...choices);
    return options;
  };
  const builtIn = Object.entries(COLORS).map(([id, choice]) => new Option(choice.title, id));
  const mine = palettes.map((palette, index) => new Option(palette.name, "palette-" + index));
  const chosen = page.palette ? palettes.findIndex(palette => sameColors(palette, page.palette)) : -1;
  if (page.palette && chosen < 0) mine.unshift(new Option("This page’s palette", "kept"));
  select.append(...mine.length ? [group("Built in", builtIn), group("Your palettes", mine)] : builtIn);
  select.value = !page.palette ? page.color : chosen < 0 ? "kept" : "palette-" + chosen;
  select.onchange = () => {
    if (select.value.startsWith("palette-")) {
      const { colors } = palettes[select.value.slice(8)];
      page.palette = { colors: [...colors], main: colors.indexOf(mostColorful(colors)) };
    } else if (select.value !== "kept") {
      page.color = select.value;
      delete page.palette;
    }
    changed(true);
    drawColorChoices();
    byId("color-choices").querySelector("select").focus();
  };
  label.append(select);
  box.replaceChildren(label);
  const more = byId("palette-main");
  more.hidden = !page.palette;
  more.replaceChildren();
  if (!page.palette) return;
  const main = el("div", undefined, "sites-swatches");
  main.setAttribute("role", "group");
  main.setAttribute("aria-label", "Color for links and buttons");
  main.append(...page.palette.colors.map((color, index) => {
    const swatch = button("", () => {
      page.palette.main = index;
      changed(true);
      main.childNodes.forEach((other, position) => other.setAttribute("aria-pressed", String(position === index)));
    });
    swatch.style.background = color;
    swatch.title = color;
    swatch.setAttribute("aria-label", color);
    swatch.setAttribute("aria-pressed", String(index === page.palette.main));
    return swatch;
  }));
  more.append(el("span", "Color for links and buttons", "sites-label"), main,
    el("small", "Colors get slightly darker or lighter where text would be hard to read."));
}

function drawSettings() {
  const row = el("div", undefined, "sites-choices");
  const set = name => value => { page[name] = value; changed(true); };
  const colors = el("div", undefined, "sites-field");
  colors.id = "color-choices";
  const main = el("div", undefined, "sites-field");
  main.id = "palette-main";
  row.append(colors, selectFor("Background", BACKGROUNDS, page.background, set("background")),
    selectFor("Lettering", FONTS, page.font, set("font")));
  byId("settings").replaceChildren(
    fieldFor("title", { title: "Page name", limit: 80, hint: "Shown in the browser tab and when someone shares the link." }, page.title, set("title")),
    fieldFor("description", { title: "Short description", limit: 200, hint: "Shown under the name when someone shares the link." }, page.description, set("description")), row, main);
  drawColorChoices();
}

// Shrinks the picture in the browser. Drawing it again also removes where and when it was taken.
async function shrink(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("This picture can’t be opened. Use a JPEG, PNG or WebP picture."); }
  for (const [size, quality] of [[1600, .85], [1280, .75], [960, .6]]) {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = el("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // WebP keeps see-through areas. Browsers that can't make it return a PNG, so use JPEG there unless it's small.
    let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", quality));
    if (blob?.type !== "image/webp" && !(blob?.size < 700000)) {
      const context = canvas.getContext("2d");
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    }
    if (blob && blob.size <= 950000) return blob;
  }
  throw new Error("This picture is too large.");
}
const base64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(",")[1]);
  reader.onerror = () => reject(new Error("This picture can’t be opened."));
  reader.readAsDataURL(blob);
});

function imageField(field, value, update) {
  const box = el("div", undefined, "sites-image");
  const feedback = el("p");
  feedback.setAttribute("role", "status");
  const input = el("input");
  input.type = "file";
  input.accept = "image/*";
  input.className = "visually-hidden";
  input.setAttribute("aria-label", field.title);
  const thumbnail = el("img");
  thumbnail.alt = "";
  const choose = el("label", "", "sites-file");
  const words = el("span");
  choose.append(words, input);
  const remove = button("Remove picture", () => { value = undefined; update(undefined); draw(); input.focus(); });
  const draw = () => {
    words.textContent = value ? "Change picture" : "Choose a picture";
    remove.hidden = thumbnail.hidden = !value;
    if (value) {
      thumbnail.dataset.image = value;
      if (pictures.has(value)) thumbnail.src = pictures.get(value);
    }
  };

  async function add(file) {
    const current = info.id;
    if (!value && imagesIn(page).length >= LIMITS.images) {
      feedback.textContent = "A page can have up to " + LIMITS.images + " pictures.";
      return;
    }
    input.disabled = edited.disabled = true;
    feedback.textContent = "Adding the picture…";
    try {
      const blob = await shrink(file);
      const { image } = await api("image-add", { id: current, data: await base64(blob) });
      if (info?.id !== current) return;
      pictures.set(image, URL.createObjectURL(blob));
      value = image;
      update(image);
      draw();
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    } finally { input.disabled = edited.disabled = false; }
  }
  input.onchange = () => {
    const [file] = input.files;
    input.value = "";
    if (file) add(file);
  };
  const edited = button("From Photo editor", async () => {
    const current = info.id, picked = await choosePhoto(connection);
    if (picked && info?.id === current) add(picked.blob);
  });
  draw();
  box.append(thumbnail, choose, edited, remove, feedback);
  return box;
}

// The draft's pictures are private, so they load through the signed-in session.
async function loadPictures() {
  const { id } = info;
  await Promise.all(imagesIn(page).filter(image => !pictures.has(image)).map(async image => {
    const { type, data } = await api("image-get", { id, image });
    if (info?.id !== id) return;
    const address = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), character => character.charCodeAt(0))], { type }));
    pictures.set(image, address);
    for (const thumbnail of document.querySelectorAll('img[data-image="' + image + '"]')) thumbnail.src = address;
  })).catch(() => { if (info?.id === id) status.textContent = "Some pictures couldn’t be loaded. Reload to try again."; });
  if (info?.id === id) drawPreview();
}

// ---- Sections ----

const nameOf = section => (section.heading || section.label || section.caption || section.body || "").trim().split("\n")[0].slice(0, 60);

// Moves an entry, redraws, and keeps the keyboard on the same button.
function movers(list, index, what, redraw) {
  const move = step => {
    [list[index], list[index + step]] = [list[index + step], list[index]];
    redraw(index + step, step);
    byId("sections-status").textContent = "Moved " + what + " to place " + (index + step + 1) + " of " + list.length + ".";
    changed();
  };
  const up = button("↑", () => move(-1));
  const down = button("↓", () => move(1));
  up.setAttribute("aria-label", "Move " + what + " up");
  down.setAttribute("aria-label", "Move " + what + " down");
  up.dataset.step = "-1";
  down.dataset.step = "1";
  up.disabled = !index;
  down.disabled = index === list.length - 1;
  return [up, down];
}
function focusMover(row, step) {
  const wanted = row?.querySelector('[data-step="' + step + '"]');
  (wanted?.disabled ? row.querySelector('[data-step="' + -step + '"]') : wanted)?.focus();
}

function drawSections() {
  byId("sections").replaceChildren(...page.sections.map((section, index) => {
    const { title, fields } = SECTIONS[section.kind];
    const row = el("li", undefined, "card");
    const box = el("details");
    box.open = index === openSection;
    const summary = el("summary");
    const about = el("span", nameOf(section), "sites-about");
    summary.append(el("strong", title), about);
    // Fields are made when the section opens, so long pages stay quick.
    const body = el("div", undefined, "sites-fields");
    const fill = () => {
      if (body.children.length) return;
      for (const [name, field] of Object.entries(fields)) {
        body.append(field.type === "items" ? itemsField(section, field) : fieldFor(name, field, section[name], value => {
          section[name] = value;
          about.textContent = nameOf(section);
          changed();
        }));
      }
      const actions = el("div", undefined, "sites-row");
      const remove = button("Delete section");
      confirmFirst(remove, "Click again to delete", () => {
        page.sections.splice(index, 1);
        openSection = -1;
        drawSections();
        changed();
        (byId("sections").children[Math.min(index, page.sections.length - 1)]?.querySelector("summary") || byId("add-kind")).focus();
      });
      actions.append(remove);
      body.append(actions);
    };
    if (box.open) fill();
    box.ontoggle = () => {
      if (box.open) { fill(); openSection = index; highlight(index); }
      else if (openSection === index) openSection = -1;
    };
    box.append(summary, body);
    const buttons = el("div", undefined, "sites-move");
    buttons.append(...movers(page.sections, index, title.toLowerCase() + " section", (next, step) => {
      if (openSection === index) openSection = next;
      else if (openSection === next) openSection = index;
      drawSections();
      focusMover(byId("sections").children[next]?.querySelector(".sites-move"), step);
    }));
    row.append(box, buttons);
    return row;
  }));
  byId("add").disabled = page.sections.length >= LIMITS.sections;
}

function itemsField(section, field) {
  const box = el("fieldset", undefined, "sites-items");
  const list = el("ol");
  const add = button(field.add, () => {
    section.items.push({});
    draw();
    list.lastElementChild.querySelector("input, textarea").focus();
    changed();
  });
  section.items ||= [];
  const draw = () => {
    list.replaceChildren(...section.items.map((item, index) => {
      const row = el("li");
      for (const [name, part] of Object.entries(field.fields)) {
        row.append(fieldFor(name, part, item[name], value => { item[name] = value; changed(); }));
      }
      const actions = el("div", undefined, "sites-row");
      const what = "line " + (index + 1);
      const remove = button("Remove", () => {
        section.items.splice(index, 1);
        draw();
        changed();
        add.focus();
      });
      remove.setAttribute("aria-label", "Remove " + what);
      actions.append(...movers(section.items, index, what, (next, step) => { draw(); focusMover(list.children[next], step); }), remove);
      row.append(actions);
      return row;
    }));
    add.disabled = section.items.length >= LIMITS.items;
  };
  draw();
  box.append(el("legend", field.title), list, add);
  return box;
}

const kinds = byId("add-kind");
kinds.append(...Object.entries(SECTIONS).map(([kind, { title }]) => new Option(title, kind)));
kinds.value = "text";
byId("add").onclick = () => {
  page.sections.push({ kind: kinds.value, ...(SECTIONS[kinds.value].fields.items && { items: [{}] }) });
  openSection = page.sections.length - 1;
  drawSections();
  changed();
  const row = byId("sections").lastElementChild;
  row.scrollIntoView({ block: "nearest" });
  row.querySelector("summary").focus();
};

// ---- Preview ----

// The preview is one document that is updated in place, so it keeps its scroll position while typing.
function drawPreview(styles) {
  const inside = preview.contentDocument;
  if (!inside?.head || !page) return;
  if (!inside.head.children.length || styles) {
    let sheet = inside.querySelector("style");
    if (!sheet) {
      sheet = inside.createElement("style");
      inside.head.append(sheet);
      inside.documentElement.lang = "en";
      inside.addEventListener("click", event => {
        if (event.target.closest("a")) event.preventDefault();
        const section = event.target.closest("[data-section]");
        if (!section || !page) return;
        const box = byId("sections").children[section.dataset.section]?.querySelector("details");
        if (!box) return;
        for (const other of byId("sections").querySelectorAll("details[open]")) if (other !== box) other.open = false;
        box.open = true;
        show("edit");
        box.scrollIntoView({ block: "nearest" });
      });
    }
    sheet.textContent = drawStyles(page) + "[data-section]{cursor:pointer;scroll-margin:2rem}";
  }
  const opened = [...inside.querySelectorAll("details")].map(box => box.open);
  const main = inside.createElement("main");
  main.innerHTML = drawBody(page, id => pictures.get(id) || "data:,");
  main.querySelectorAll("details").forEach((box, index) => { box.open = opened[index]; });
  inside.body.replaceChildren(main);
}
function highlight(index) {
  preview.contentDocument?.querySelector('[data-section="' + index + '"]')?.scrollIntoView({ block: "nearest" });
}
// Firefox replaces the first empty document once the frame loads.
preview.addEventListener("load", () => drawPreview(true));

function press(group, control) {
  for (const other of group.querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === control));
}
const widths = byId("widths");
for (const control of widths.querySelectorAll("button")) control.onclick = () => {
  press(widths, control);
  preview.classList.toggle("phone", control.dataset.width === "phone");
};
// Small screens show the form or the preview, not both.
const views = document.querySelector(".sites-views");
function show(view) {
  press(views, views.querySelector('[data-view="' + view + '"]'));
  document.querySelector(".sites-columns").dataset.showing = view;
}
for (const control of views.querySelectorAll("button")) control.onclick = () => show(control.dataset.view);

// ---- Publishing ----

const suggestion = title => title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-+|-+$/g, "");

function showSharing(message = "") {
  const { live, blocked, slug, access, people = [], levels = [] } = info;
  byId("sharing-heading").textContent = live ? "This page is published" : "Publish this page";
  byId("sharing-text").textContent = blocked ? "The owner of CM Apps took this page down, so its link doesn’t open."
    : live ? "Changing the address stops the old link from working."
    : "Give the page an address and choose who can open it.";
  accessField.value = access;
  passwordField.value = "";
  peopleField.value = people.join("\n");
  for (const box of levelBoxes()) box.checked = levels.includes(Number(box.value));
  showAccess();
  slugField.value = slug || suggestion(page.title);
  byId("sharing-publish").textContent = live ? "Publish changes" : "Publish";
  byId("sharing-publish").disabled = blocked;
  byId("unpublish").hidden = !live;
  const line = byId("sharing-link");
  line.hidden = !live || blocked;
  line.querySelector("a").textContent = "pages.charlesmaus.com/" + slug;
  line.querySelector("a").href = PUBLIC + "/" + slug;
  byId("sharing-status").textContent = message;
}
const levelBoxes = () => [...byId("page-levels").querySelectorAll("input")];
function showAccess() {
  const choice = accessField.value, kept = info.access === "password";
  byId("password-field").hidden = choice !== "password";
  byId("people-field").hidden = choice !== "people";
  passwordField.required = choice === "password" && !kept;
  // A hidden field must not stop the form.
  passwordField.disabled = choice !== "password";
  byId("password-hint").textContent = kept ? "Leave this empty to keep the current password. After a change, everyone needs the new one."
    : "Write it down: it can be changed later, but not shown again. Don’t use a password you use anywhere else.";
  // Search engines can only open a page that everyone can.
  searchField.disabled = choice !== "link";
  searchField.checked = choice === "link" && page.search;
}
accessField.onchange = showAccess;

function openSharing() {
  showSharing();
  sharing.showModal();
}
byId("share").onclick = openSharing;

// Without sharing, the page keeps the sharing it has.
async function publish(slug, sharing = {}) {
  await save();
  const first = !info.live;
  info = await api("publish", { id: info.id, slug, revision: info.revision, ...sharing });
  saved.textContent = "Published.";
  if (first) window.cmConfetti?.rain();
  showState();
}
byId("publish").onclick = event => {
  if (!info.live) return openSharing();
  busy(event.currentTarget, saved, () => publish(info.slug)).then(() => info && showState());
};
sharingForm.onsubmit = event => {
  event.preventDefault();
  busy(byId("sharing-publish"), byId("sharing-status"), async () => {
    const slug = suggestion(slugField.value);
    slugField.value = slug;
    if (!SLUG.test(slug)) throw new Error("Use at least 3 letters or numbers for the address.");
    const access = accessField.value;
    // Leaving the password out keeps the one the page has.
    const sharing = { access, ...(access === "password" && { password: passwordField.value || undefined }), ...(access === "people" && {
      people: peopleField.value.split(/[\s,;]+/).filter(Boolean), levels: levelBoxes().filter(box => box.checked).map(box => Number(box.value)) }) };
    if (page.search !== searchField.checked) {
      page.search = searchField.checked;
      changed();
    }
    await publish(slug, sharing);
    showSharing(sharing.password ? "Published. Send people the link and the password." : access === "people" ? "Published. Send people the link." : "Published.");
  });
};
confirmFirst(byId("unpublish"), "Click again to take down", () => busy(byId("unpublish"), byId("sharing-status"), async () => {
  info = await api("unpublish", { id: info.id });
  saved.textContent = "This page is no longer public.";
  showState();
  showSharing("Taken down. The address is kept for you, so publishing again brings the same link back.");
}));
byId("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(PUBLIC + "/" + info.slug);
    byId("sharing-status").textContent = "Link copied.";
  } catch { byId("sharing-status").textContent = "Copying isn’t allowed here. Select the link and copy it instead."; }
};
for (const control of document.querySelectorAll("[data-close]")) control.onclick = () => control.closest("dialog").close();

// ---- QR codes ----

const codes = setUpCodes({ PUBLIC, el, button, api, busy, confirmFirst, friendly, suggestion });
byId("page-code").onclick = () => codes.forPage(info);

// ---- Sign in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await save(); } catch (error) { saved.textContent = error.message; return; }
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
const request = text => {
  const link = el("a", text);
  link.href = "https://login.charlesmaus.com/#invite-request-card";
  return link;
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Sites is invite-only. ", request("Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  status.textContent = "Loading…";
  await refresh();
  status.textContent = "";
  byId("library").hidden = false;
  const id = new URLSearchParams(location.search).get("page");
  if (id) await openPage(id);
}).catch(error => {
  status.replaceChildren(error.message, " ", request("CM Apps homepage"));
  byId("sign-in").hidden = false;
});
