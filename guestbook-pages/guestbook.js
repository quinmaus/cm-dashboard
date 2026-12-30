// The page for people who make guest books. Guests use only sign/.
import { allPages, button, coverNode, covers, drawingCanvas, el, pageNode, plural, post, quiet, reader, soundBlob, titlePage } from "./book.js?v=1";
import qrcode from "./qrcode.js";
import { zip } from "./zip.js?v=1";

const byId = id => document.getElementById(id);
const status = byId("status");
const editorStatus = byId("editor-status");
const dialog = byId("dialog");
const panel = byId("panel");
const tabs = ["pages", "setup"];
const kindNames = { note: "Write a note", drawing: "Draw a picture", voice: "Leave a voice message" };
const starts = {
  wedding: ["Wedding", "blush", "Our wedding", "Thank you for celebrating with us.", ["What’s your best advice for us?", "What’s your favorite memory of us?", "Where should we go for our first anniversary?"]],
  birthday: ["Birthday", "confetti", "Happy birthday!", "Leave a birthday wish.", ["What’s your favorite memory together?", "What should happen this year?"]],
  graduation: ["Graduation", "midnight", "Graduation party", "Thanks for coming!", ["What’s your best advice for what comes next?", "What did you wish you knew at this age?"]],
  home: ["Home or cabin", "forest", "Our guest book", "Thanks for staying with us.", ["What was the best part of your visit?", "What should the next guests know?"]],
  blank: ["Anything else", "linen", "Guest book", "Please leave us a page.", []]
};
const link = id => new URL("sign/?book=" + id, location.origin + location.pathname).href;

// The open book: { id, revision, open, book, count }.
let current;
let tab = "pages";
let dirty = false;
let pages;
let view;
let books = [];

async function api(action, value) {
  try { return await post(action, value, sessionStorage.getItem("cm-apps.session")); }
  catch (error) {
    if (error.message !== "Sign in again.") throw error;
    // This renews a session that ran out while the page was open.
    await cmSession.request("account");
    return post(action, value, sessionStorage.getItem("cm-apps.session"));
  }
}

async function work(control, busy, run, feedback = editorStatus) {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = busy;
  try { feedback.textContent = await run() || ""; }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}

function ask(title, message, action, run) {
  const feedback = el("p", { role: "status" });
  const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
    el("div", { className: "book-actions" }, confirm, button("Cancel", () => dialog.close())));
  dialog.showModal();
}

// ---- The shelf ----

function drawKinds() {
  byId("kinds").replaceChildren(...Object.values(starts).map(([name, cover, title, welcome, prompts]) => {
    const node = button("", () => work(node, "Making your book…", async () => {
      const kinds = Object.keys(kindNames), id = crypto.randomUUID();
      current = await api("save", { id, revision: null, open: false,
        book: { title, date: "", welcome, cover, kinds, prompts, seconds: Number(cmLayout.setting("seconds")) || 60, read: false } });
      pages = [];
      go(id, "setup");
    }, status));
    const swatch = el("span", { className: "book-swatch" });
    swatch.dataset.cover = cover;
    node.append(swatch, name);
    return node;
  }));
}

const badge = open => el("span", { className: "book-badge" + (open ? " on" : ""), textContent: open ? "Open" : "Closed" });
function drawShelf() {
  const order = cmLayout.setting("order");
  const sorted = [...books].sort((a, b) => order === "name" ? a.title.localeCompare(b.title) : b.updated - a.updated);
  byId("book-list").replaceChildren(...sorted.map(book => {
    const open = el("a", { href: "?open=" + book.id }, coverNode(book), el("strong", { textContent: book.title }));
    open.onclick = event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      go(book.id);
    };
    return el("li", {}, open, el("p", {}, badge(book.open), " " + plural(book.count, "page")));
  }));
  if (!sorted.length) byId("book-list").append(el("li", { className: "book-empty", textContent: "No books yet. Pick a kind above to make one." }));
}

// ---- Moving between pages ----

const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");
function go(id, next = "pages") {
  if (!leave(id)) return;
  history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "pages" && { tab: next }) }) : location.pathname);
  route();
}

async function route() {
  const query = new URLSearchParams(location.search), id = query.get("open");
  tab = tabs.includes(query.get("tab")) ? query.get("tab") : "pages";
  const here = view = {};
  quiet();
  byId("home").hidden = Boolean(id);
  byId("editor").hidden = !id;
  document.title = "Guest book | CM Apps";
  if (!id) {
    current = undefined;
    setDirty(false);
    status.textContent = "Loading your books…";
    try {
      const { books: list, used } = await api("list");
      if (here !== view) return;
      books = list;
      drawShelf();
      status.textContent = used < .8 ? "" : used < .98 ? "Guest book storage is " + Math.round(used * 100) + "% full. When it’s full, guests can’t add pages."
        : "Guest book storage is full, so guests can’t add pages. Download an old book, then delete it to make room.";
    } catch (error) { if (here === view) status.textContent = error.message; }
    return;
  }
  if (current?.id !== id || (!dirty && tab === "pages")) {
    if (current?.id !== id) {
      current = undefined;
      pages = undefined;
      setDirty(false);
      byId("editor-title").textContent = "";
      byId("editor-state").hidden = true;
      byId("editor-actions").replaceChildren();
      panel.replaceChildren();
      editorStatus.textContent = "Opening…";
    }
    try {
      const loaded = await api("get", { id });
      if (here !== view) return;
      if (loaded.count !== current?.count) pages = undefined;
      current = loaded;
    } catch (error) {
      if (here === view) editorStatus.textContent = error.message;
      return;
    }
  }
  editorStatus.textContent = "";
  drawEditor();
}
addEventListener("popstate", () => {
  const id = new URLSearchParams(location.search).get("open");
  if (leave(id)) route();
  else history.pushState(null, "", "?" + new URLSearchParams({ open: current.id, tab }));
});
addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });
byId("back").onclick = event => { event.preventDefault(); go(); };
for (const node of document.querySelectorAll("[data-tab]")) {
  node.onclick = () => current && go(current.id, node.dataset.tab);
  node.onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step || !current) return;
    const next = tabs[(tabs.indexOf(node.dataset.tab) + step + tabs.length) % tabs.length];
    go(current.id, next);
    byId("tab-" + next).focus();
  };
}

// ---- One book ----

function setDirty(value) {
  dirty = value;
  const save = byId("save");
  if (save) save.textContent = value ? "Save changes" : "Saved";
  save?.classList.toggle("primary", value);
}

let saving = false;
async function save(open = current.open) {
  // Typing while a save is on its way stays unsaved, so it isn't lost.
  if (saving) throw new Error("Still saving. Try again in a moment.");
  saving = true;
  const { id, revision, book } = current, sent = JSON.stringify(book);
  try {
    const saved = await api("save", { id, revision, open, book });
    if (current?.id !== id) return;
    const same = JSON.stringify(current.book) === sent;
    current = { ...saved, book: current.book };
    setDirty(!same);
    drawHead();
  } finally { saving = false; }
}

function drawHead() {
  const { id, open, book, count } = current;
  byId("editor-title").textContent = book.title || "Untitled";
  document.title = (book.title || "Untitled") + " | Guest book";
  const state = byId("editor-state");
  state.hidden = false;
  state.textContent = open ? "Open" : "Closed";
  state.classList.toggle("on", open);
  byId("tab-pages").textContent = "Pages" + (count ? " (" + count + ")" : "");
  const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved."; }));
  saveButton.id = "save";
  const openButton = open
    ? button("Close the book", () => ask("Close this book?", "Guests won’t be able to sign it. If an iPad lost its connection, check that its pages have arrived first.", "Close the book",
      async () => { await save(false); editorStatus.textContent = "Closed."; }))
    : button("Open for guests", () => work(openButton, "Opening…", async () => { await save(true); setUp(); }), "primary");
  const print = button("Print", () => work(print, "Getting the pages ready…", printBook));
  const download = button("Download everything", () => work(download, "Getting your files ready…", downloadBook));
  byId("editor-actions").replaceChildren(saveButton, openButton, ...(open ? [button("Set up an iPad", setUp)] : []), ...(count ? [print, download] : []),
    button("Delete", () => ask("Delete this book?", count ? "This also deletes " + plural(count, "page") + ". You can’t undo it." : "You can’t undo it.", "Delete", async () => {
      await api("delete", { id });
      setDirty(false);
      go();
    }), "book-delete"));
  setDirty(dirty);
}

function codeNode(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = "";
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  const node = el("div", { className: "book-code", role: "img", "aria-label": "QR code for the guest link" });
  node.innerHTML = `<svg viewBox="0 0 ${count + 8} ${count + 8}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${count + 8}v${count + 8}H0z"/><path d="${path}"/></svg>`;
  return node;
}

function setUp() {
  const address = link(current.id);
  const field = el("input", { value: address, readOnly: true, onfocus: () => field.select() });
  const feedback = el("p", { role: "status" });
  const copy = button("Copy link", async () => {
    try { await navigator.clipboard.writeText(address); feedback.textContent = "Link copied."; }
    catch { field.focus(); feedback.textContent = "Copy the link above."; }
  }, "primary");
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: "Set up your guest book" }),
    el("div", { className: "book-setup" }, codeNode(address), el("ol", {},
      el("li", { textContent: "Scan this code with the iPad’s camera, or open the link on it. Guests can also scan it to sign from their own phones." }),
      current.book.kinds.includes("voice") && el("li", { textContent: "Leave one voice message yourself, and allow the microphone when the iPad asks." }),
      el("li", {}, "To keep guests on this page, use Apple’s ", el("a", { href: "https://support.apple.com/en-us/111795", target: "_blank", rel: "noopener", textContent: "Guided Access" }), "."))),
    el("label", { className: "book-field" }, "Guest link", field), feedback,
    el("div", { className: "book-actions" }, copy, el("a", { href: address, target: "_blank", rel: "noopener", textContent: "Open the guest page" }), button("Done", () => dialog.close())));
  dialog.showModal();
}

function drawEditor() {
  drawHead();
  for (const node of document.querySelectorAll("[data-tab]")) {
    const selected = node.dataset.tab === tab;
    node.setAttribute("aria-selected", String(selected));
    node.tabIndex = selected ? 0 : -1;
  }
  panel.setAttribute("aria-labelledby", "tab-" + tab);
  if (tab === "setup") drawSetup();
  else drawPages();
}

// ---- Cover and settings ----

function drawSetup() {
  const { book } = current;
  const preview = el("div", { className: "book-preview" }, coverNode(book));
  const changed = () => {
    preview.replaceChildren(coverNode(book));
    byId("editor-title").textContent = book.title || "Untitled";
    setDirty(true);
  };
  const field = (text, name, props, tag = "input") => {
    const node = el(tag, { ...props, value: book[name] });
    node.oninput = () => { book[name] = node.value; changed(); };
    return el("label", { className: "book-field" }, text, node);
  };
  const check = (text, checked, change) => {
    const node = el("input", { type: "checkbox", checked });
    node.onchange = () => { change(node.checked); changed(); };
    return el("label", { className: "book-check" }, node, text);
  };
  const choices = el("div", { className: "book-covers", role: "radiogroup", "aria-label": "Cover" }, ...Object.entries(covers).map(([id, { name }]) => {
    const input = el("input", { type: "radio", name: "cover", value: id, checked: id === book.cover });
    input.onchange = () => { book.cover = id; changed(); };
    const swatch = el("span", { className: "book-swatch" });
    swatch.dataset.cover = id;
    return el("label", {}, input, swatch, name);
  }));
  const questions = el("textarea", { rows: 4, value: book.prompts.join("\n"), placeholder: "What’s your favorite memory of us?" });
  questions.oninput = () => { book.prompts = questions.value.split("\n").map(line => line.trim()).filter(Boolean); changed(); };
  const seconds = el("select", {}, new Option("30 seconds", 30), new Option("1 minute", 60), new Option("2 minutes", 120));
  seconds.value = book.seconds;
  seconds.onchange = () => { book.seconds = Number(seconds.value); changed(); };
  panel.replaceChildren(el("div", { className: "book-design" }, el("div", {},
    el("section", { className: "card" }, el("h3", { textContent: "Cover" }), field("Title", "title", { maxLength: 80, required: true }),
      field("Line under the title (optional)", "date", { maxLength: 60, placeholder: "June 12, 2027" }), choices),
    el("section", { className: "card" }, el("h3", { textContent: "Inside" }), field("Welcome line (optional)", "welcome", { maxLength: 200 }),
      el("label", { className: "book-field" }, "Questions for guests, one on each line (optional)", questions),
      el("p", { textContent: "Each guest sees one question and can ask for another. You can have up to 8." })),
    el("section", { className: "card" }, el("h3", { textContent: "What guests can do" }),
      ...Object.entries(kindNames).map(([kind, name]) => check(name, book.kinds.includes(kind), on => {
        book.kinds = Object.keys(kindNames).filter(item => item === kind ? on : book.kinds.includes(item));
      })),
      el("label", { className: "book-field book-short" }, "Voice messages can be up to", seconds),
      check("Let anyone with the link read the book", book.read, on => { book.read = on; }),
      el("p", { textContent: "When this is off, only you can see the pages. Hidden pages never show to guests." }))), preview));
}

// ---- Pages ----

const loadSound = async page => soundBlob(await api("sound", { id: current.id, page: page.id }));
let grid;
async function drawPages() {
  const here = view = {};
  const { id } = current;
  grid ??= cmLayout.setting("pages") === "grid";
  if (!pages) {
    panel.replaceChildren(el("p", { role: "status", textContent: "Loading pages…" }));
    try {
      const loaded = await allPages(after => api("pages", { id, after }));
      if (here !== view) return;
      pages = loaded;
      current.count = pages.length;
      drawHead();
    } catch (error) {
      if (here === view) panel.replaceChildren(el("p", { textContent: error.message }), button("Try again", drawPages));
      return;
    }
  }
  const refresh = button("Refresh", () => { pages = undefined; drawPages(); });
  if (!pages.length) {
    panel.replaceChildren(el("section", { className: "card" }, el("p", { textContent: current.open
      ? "No pages yet. They show up here as guests sign." : "No pages yet. Open the book for guests, then set it up on an iPad." }), refresh));
    return;
  }
  const show = value => { grid = value; quiet(); drawPages(); };
  const toggle = [["Book", false], ["All pages", true]].map(([text, value]) => {
    const node = button(text, () => show(value));
    node.setAttribute("aria-pressed", String(grid === value));
    return node;
  });
  const tools = (page, redraw) => {
    const hide = button(page.hidden ? "Show" : "Hide", () => work(hide, "", async () => {
      await api("hide", { id, page: page.id, hidden: !page.hidden });
      page.hidden = !page.hidden;
      redraw();
    }));
    return [hide, button("Delete", () => ask("Delete this page?", "This deletes the page by " + (page.name || "a guest") + ". You can’t undo it.", "Delete", async () => {
      await api("remove", { id, page: page.id });
      pages = pages.filter(item => item !== page);
      current.count = pages.length;
      drawHead();
      removed(page);
    }), "book-delete")];
  };
  let removed = () => drawPages();
  let content;
  if (grid) {
    content = el("div", { className: "book-grid" });
    // Long books open quicker when pages are drawn as they come into view.
    const watcher = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) if (isIntersecting) { watcher.unobserve(target); target.fill(); }
    }, { rootMargin: "600px" });
    for (const page of pages) {
      const item = el("div", { className: "book-item" }, el("div", { className: "leaf" }));
      item.dataset.cover = current.book.cover;
      item.fill = () => {
        const leaf = pageNode(page, { sound: loadSound });
        leaf.classList.toggle("is-hidden", Boolean(page.hidden));
        item.replaceChildren(leaf, el("div", { className: "page-tools" }, ...tools(page, item.fill)));
      };
      item.page = page;
      watcher.observe(item);
      content.append(item);
    }
    removed = page => { quiet(); [...content.children].find(item => item.page === page)?.remove(); if (!pages.length) drawPages(); };
  } else {
    // The reader shares this list, so a deleted page leaves the open book too.
    const shown = pages;
    content = reader(current.book, shown, { sound: loadSound, tools: page => tools(page, () => content.redraw()) });
    removed = page => { shown.splice(shown.indexOf(page), 1); if (shown.length) content.redraw(); else drawPages(); };
  }
  panel.replaceChildren(el("div", { className: "book-actions book-view" }, el("div", { className: "book-toggle", role: "group", "aria-label": "Show" }, ...toggle), refresh), content);
}

// ---- Keeping it ----

async function visiblePages() {
  const { id } = current, all = await allPages(after => api("pages", { id, after }));
  const shown = all.filter(page => !page.hidden);
  if (!shown.length) throw new Error("Every page is hidden. Show a page first.");
  return shown;
}

async function printBook() {
  const { book } = current, shown = await visiblePages(), host = byId("print");
  host.dataset.cover = book.cover;
  host.replaceChildren(titlePage(book, shown.length), ...shown.map(page => {
    const node = pageNode(page, { replays: false });
    // Browsers print pictures more dependably than drawings that are still on a canvas.
    const canvas = node.querySelector("canvas");
    canvas?.replaceWith(el("img", { className: "page-drawing", alt: "", src: canvas.toDataURL() }));
    return node;
  }));
  await Promise.all([...host.querySelectorAll("img")].map(image => image.decode().catch(() => {})));
  // Kept until the next time, because iPads return from print() before the pages are drawn.
  print();
}

const fileName = text => text.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().replace(/^\.+/, "").slice(0, 60);
async function downloadBook() {
  const { book } = current, shown = await visiblePages();
  const files = [], text = [book.title, book.date, ""].filter((line, index) => line || index === 2);
  for (const [index, page] of shown.entries()) {
    const number = String(index + 1).padStart(3, "0"), base = number + " " + (fileName(page.name) || "A guest");
    let what = page.text;
    if (page.kind === "drawing") {
      const canvas = drawingCanvas(page.strokes, 2000), context = canvas.getContext("2d");
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fffdf7";
      context.fillRect(0, 0, 1000, 750);
      const name = "Drawings/" + base + ".png";
      files.push({ name, blob: await new Promise(resolve => canvas.toBlob(resolve, "image/png")), at: page.at });
      what = "[" + name + "]";
    } else if (page.kind === "voice") {
      editorStatus.textContent = "Getting voice messages… page " + (index + 1) + " of " + shown.length;
      const blob = await loadSound(page), name = "Voice messages/" + base + { "audio/mp4": ".m4a", "audio/webm": ".webm", "audio/ogg": ".ogg" }[page.type];
      files.push({ name, blob, at: page.at });
      what = "[" + name + "]";
    }
    text.push(number + ". " + (page.name || "A guest") + ", " + new Date(page.at).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }),
      ...(page.prompt ? [page.prompt] : []), what, "");
  }
  files.unshift({ name: "Guest book.txt", blob: new Blob(["\uFEFF" + text.join("\r\n").replace(/\r?\n/g, "\r\n")]), at: Date.now() });
  const url = URL.createObjectURL(await zip(files));
  el("a", { href: url, download: (fileName(book.title) || "Guest book") + ".zip" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return "Downloaded " + plural(shown.length, "page") + ".";
}

// ---- Start ----

dialog.addEventListener("close", () => dialog.replaceChildren());
byId("sign-in").onclick = event => {
  event.currentTarget.disabled = true;
  cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
};
byId("sign-out").onclick = async event => {
  event.currentTarget.disabled = true;
  await cmSession.request("signout").catch(() => {});
  cmSession.clear();
  location.reload();
};

status.textContent = "Opening Guest book…";
try {
  const session = await cmSession.load();
  status.textContent = "";
  byId("sign-in").hidden = Boolean(session);
  if (session) {
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    drawKinds();
    route();
  } else {
    status.append("Guest book is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
  }
} catch (error) {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
}
