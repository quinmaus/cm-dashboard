// The list of saved diagrams, and opening, saving and exporting one.
import * as connection from "./google-drive.js";
import { library, NeedsConnection, titleOf } from "./library.js";
import * as editor from "./editor.js";
import { clean, template, toPng, toSvg, uid } from "./model.js";

const byId = id => document.getElementById(id);
const status = byId("status"), galleryStatus = byId("gallery-status"), saveState = byId("save-state"), title = byId("title");
const drive = library(connection);
const untitled = "Untitled diagram";
const starts = {
  flow: ["Flowchart", "Steps and decisions joined with arrows"],
  mind: ["Mind map", "Ideas branching from one topic"],
  blank: ["Blank page", "Start with nothing and add shapes"]
};
let account = "", files = [], open = null;

// ---- Copies kept on this device until Google Drive has them ----

const draftKey = key => "cm-diagrams.draft." + account + "." + key;
function drafts() {
  const found = [];
  for (let index = 0; index < localStorage.length; index++) {
    const name = localStorage.key(index);
    if (!name.startsWith(draftKey(""))) continue;
    try {
      const draft = JSON.parse(localStorage.getItem(name));
      found.push({ ...draft, key: name.slice(draftKey("").length), doc: clean(draft.doc) });
    } catch { /* Not readable, so there is nothing to show. */ }
  }
  return found;
}
function keepDraft() {
  try {
    localStorage.setItem(draftKey(open.key), JSON.stringify({ id: open.id, base: open.base, title: open.title, doc: editor.current(), stamp: Date.now() }));
    return true;
  } catch { return false; }
}
const dropDraft = key => localStorage.removeItem(draftKey(key));

// ---- Saving ----

const states = { saving: "Saving…", saved: "Saved to Google Drive", device: "Saved on this device only", failed: "Couldn’t save to Google Drive. Trying again soon.",
  lost: "Not saved. Download a copy to keep it." };
function show(state) {
  saveState.textContent = states[state] || "";
  saveState.dataset.state = state;
  byId("save-connect").hidden = state !== "device";
}
let timer;
function changed() {
  if (!open) return;
  open.edits++;
  const kept = keepDraft();
  show(kept ? connection.connected() ? "saving" : "device" : "lost");
  clearTimeout(timer);
  timer = setTimeout(save, 1200);
}

// Saves run one at a time, so a slow one can't replace a newer one.
let queue = Promise.resolve();
function save() {
  clearTimeout(timer);
  const file = open;
  if (!file || !file.edits || file.edits === file.savedEdits) return queue;
  // Taken now, because another diagram may be open by the time this runs.
  const doc = JSON.parse(JSON.stringify(editor.current())), name = file.title, edits = file.edits;
  queue = queue.then(async () => {
    if (edits <= file.savedEdits) return;
    try {
      if (!await connection.resume()) throw new NeedsConnection();
      const saved = await drive.save(file.id, name, doc);
      file.savedEdits = edits;
      file.id = saved.id;
      file.base = saved.modifiedTime;
      if (file.edits === edits) dropDraft(file.key);
      else if (open === file) keepDraft();
      if (open === file) {
        address({ file: saved.id }, true);
        show(file.edits === edits ? "saved" : "saving");
      }
    } catch (error) {
      if (open !== file) return;
      show(error instanceof NeedsConnection ? "device" : "failed");
      if (!(error instanceof NeedsConnection)) timer = setTimeout(save, 15000);
    }
  });
  return queue;
}
byId("save-connect").onclick = () => connection.connect().then(() => { show("saving"); return save(); }).catch(problem);

// ---- Moving between the list and a diagram ----

function address(values, replace) {
  const url = location.pathname + (Object.keys(values).length ? "?" + new URLSearchParams(values) : "");
  if (url === location.pathname + location.search) return;
  history[replace ? "replaceState" : "pushState"](null, "", url);
}
function problem(error) {
  const place = open ? byId("editor-status") : galleryStatus;
  place.textContent = error?.message || String(error);
  place.hidden = false;
}

function showEditor(file, doc, fresh) {
  open = { edits: 0, savedEdits: 0, ...file };
  byId("gallery").hidden = true;
  byId("editor").hidden = false;
  byId("editor-status").hidden = true;
  document.documentElement.dataset.editing = "";
  title.value = open.title;
  document.title = open.title + " | Diagrams";
  show(open.id ? "saved" : "");
  editor.open(doc, { onChange: changed, fresh });
  byId("canvas").focus({ preventScroll: true });
}

function create(kind, replace) {
  address({ new: kind }, replace);
  showEditor({ key: uid(), title: untitled }, template(kind, cmLayout.setting("line")), true);
}

let opening = 0;
async function openFile(id) {
  const turn = ++opening;
  const draft = drafts().find(item => item.id === id);
  leave();
  galleryStatus.textContent = "Opening…";
  byId("gallery").hidden = false;
  try {
    if (!await connection.resume()) {
      if (draft) return openDraft(draft);
      throw new NeedsConnection("Connect Google Drive to open this diagram.");
    }
    const info = await drive.info(id);
    if (info.trashed) throw new Error("This diagram is in your Google Drive trash. Restore it there to open it.");
    const doc = await drive.read(id);
    if (turn !== opening) return;
    galleryStatus.textContent = "";
    if (draft && draft.base === info.modifiedTime) return openDraft(draft);
    showEditor({ key: draft ? uid() : id, id, base: info.modifiedTime, title: titleOf(info) }, doc);
    if (draft) {
      // It also changed somewhere else since this device last saved, so keep both.
      const key = uid();
      localStorage.setItem(draftKey(key), JSON.stringify({ title: (draft.title + " (from this device)").slice(0, 120), doc: draft.doc, stamp: draft.stamp }));
      dropDraft(draft.key);
      problem("This diagram was changed on another device. Your unsaved changes from here are in “" + draft.title + " (from this device)”.");
    }
  } catch (error) {
    if (turn !== opening) return;
    if (draft && !(error instanceof NeedsConnection)) return openDraft(draft);
    address({}, true);
    showGallery().then(() => problem(error));
  }
}
function openDraft(draft) {
  galleryStatus.textContent = "";
  showEditor({ key: draft.key, id: draft.id, base: draft.base, title: draft.title, edits: 1 }, draft.doc);
  address(draft.id ? { file: draft.id } : { draft: draft.key }, true);
  show(connection.connected() ? "saving" : "device");
  save();
}

function leave() {
  if (!open) return;
  editor.finishText();
  save();
  open = null;
  delete document.documentElement.dataset.editing;
  document.title = "Diagrams | CM Apps";
  byId("editor").hidden = true;
  byId("use").open = false;
}

function follow() {
  const query = new URLSearchParams(location.search);
  opening++;
  if (query.get("file")) return openFile(query.get("file"));
  if (query.has("draft")) {
    const draft = drafts().find(item => item.key === query.get("draft"));
    leave();
    if (draft) return openDraft(draft);
  }
  if (Object.hasOwn(starts, query.get("new"))) { leave(); return create(query.get("new"), true); }
  leave();
  if (location.search) address({}, true);
  return showGallery();
}
addEventListener("popstate", follow);
byId("back").onclick = () => { address({}); follow(); };

// ---- The list ----

const words = () => byId("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
const pictures = new Map();

async function showGallery() {
  byId("gallery").hidden = false;
  galleryStatus.textContent = files.length ? "" : "Loading your diagrams…";
  renderFiles();
  try {
    // A diagram that is still saving should be in the list.
    await queue;
    const on = await connection.resume();
    byId("connect").hidden = on;
    if (on) files = await drive.list();
    if (open) return;
    galleryStatus.textContent = on ? "" : "Connect Google Drive to save your diagrams and open them on any device.";
    if (on) await saveDrafts();
  } catch (error) {
    if (open) return;
    byId("connect").hidden = !(error instanceof NeedsConnection);
    galleryStatus.textContent = error.message;
  }
  renderFiles();
}
// Diagrams made before Google Drive was connected, or while it was out of reach.
async function saveDrafts() {
  for (const draft of drafts().filter(item => !item.id)) {
    if (open) return;
    const saved = await drive.save(null, draft.title, draft.doc);
    dropDraft(draft.key);
    files.unshift(saved);
  }
}

function renderFiles() {
  const local = drafts();
  const items = [...local.filter(draft => !draft.id || !files.some(file => file.id === draft.id)).map(draft => ({ draft, title: draft.title, stamp: draft.stamp })),
    ...files.map(file => ({ file, title: titleOf(file), stamp: file.modifiedTime }))];
  const found = items.filter(item => words().every(word => item.title.toLowerCase().includes(word)));
  byId("files").replaceChildren(...found.map(row));
  if (items.length && !found.length) galleryStatus.textContent = "No diagram has that name.";
  else if (["No diagram has that name.", "No diagrams yet. Start one above."].includes(galleryStatus.textContent)) galleryStatus.textContent = "";
  if (!items.length && !galleryStatus.textContent) galleryStatus.textContent = "No diagrams yet. Start one above.";
}

function row({ file, draft, title, stamp }) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = file ? "?file=" + file.id : draft.id ? "?file=" + draft.id : "?draft=" + draft.key;
  const image = document.createElement("span");
  image.className = "preview";
  const name = document.createElement("strong");
  name.textContent = title;
  const when = document.createElement("small");
  when.textContent = file ? "Changed " + day(stamp) : "On this device only";
  link.append(image, name, when);
  link.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
    event.preventDefault();
    history.pushState(null, "", link.getAttribute("href"));
    follow();
  };
  const more = document.createElement("div");
  more.className = "file-actions";
  const button = (text, run) => {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = text;
    control.setAttribute("aria-label", text + " " + title);
    control.onclick = async () => {
      control.disabled = true;
      try { await run(control); } catch (error) { problem(error); } finally { control.disabled = false; }
    };
    more.append(control);
  };
  if (file) button("Copy", async () => {
    files.unshift(await drive.save(null, (title + " copy").slice(0, 120), await drive.read(file.id)));
    renderFiles();
  });
  button("Delete", async control => {
    if (!control.dataset.confirm) {
      control.dataset.confirm = "1";
      control.textContent = "Click again to delete";
      setTimeout(() => { delete control.dataset.confirm; control.textContent = "Delete"; }, 5000);
      return;
    }
    if (file) await drive.remove(file.id);
    for (const old of drafts()) if (file ? old.id === file.id : old.key === draft.key) dropDraft(old.key);
    files = files.filter(other => other !== file);
    renderFiles();
    if (file) galleryStatus.textContent = "Moved “" + title + "” to your Google Drive trash.";
  });
  item.append(link, more);
  if (draft) paint(image, draft.doc);
  else { image.file = file; watcher.observe(image); }
  return item;
}

function paint(place, doc) {
  const image = new Image();
  image.alt = "";
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSvg(doc, false));
  place.replaceChildren(image);
}
// Loads the picture of each diagram when it scrolls into view, a few at a time.
let loading = 0;
const waiting = [];
const watcher = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) { watcher.unobserve(target); waiting.push(target); }
  next();
}, { rootMargin: "200px" });
function next() {
  while (loading < 4 && waiting.length) {
    const place = waiting.shift(), { id, modifiedTime } = place.file, key = id + modifiedTime;
    if (!place.isConnected) continue;
    if (!pictures.has(key)) pictures.set(key, drive.read(id));
    loading++;
    pictures.get(key).then(doc => paint(place, doc), () => { pictures.delete(key); place.textContent = "No preview"; })
      .finally(() => { loading--; next(); });
  }
}

for (const [kind, [name, about]] of Object.entries(starts)) {
  const button = document.createElement("button");
  button.type = "button";
  const image = document.createElement("span");
  image.className = "preview";
  if (kind === "blank") image.textContent = "+";
  else paint(image, template(kind));
  const strong = document.createElement("strong");
  strong.textContent = name;
  const small = document.createElement("small");
  small.textContent = about;
  button.append(image, strong, small);
  button.onclick = () => create(kind);
  byId("starts").append(button);
}
byId("search").oninput = renderFiles;
byId("connect").onclick = () => connection.connect().then(showGallery).catch(problem);

// ---- The diagram's name and pictures ----

title.oninput = () => {
  open.title = title.value.trim() || untitled;
  document.title = open.title + " | Diagrams";
  changed();
};
title.onfocus = () => { if (title.value === untitled) title.select(); };
title.onblur = () => { if (open) title.value = open.title; };
title.onkeydown = event => { if (event.key === "Enter") byId("canvas").focus(); };

function download(blob, extension) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = open.title.replace(/[\\/:*?"<>|]/g, "_") + "." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
async function use(control, run, done) {
  const text = control.textContent;
  editor.finishText();
  byId("editor-status").hidden = true;
  control.disabled = true;
  try {
    if (!editor.current().nodes.length) throw new Error("Add a shape first.");
    await run(editor.current());
    control.textContent = done;
  } catch (error) { problem(error); byId("use").open = false; } finally {
    control.disabled = false;
    setTimeout(() => { control.textContent = text; byId("use").open = false; }, 1200);
  }
}
byId("copy-picture").onclick = event => use(event.currentTarget, async doc => {
  if (!window.ClipboardItem) throw new Error("This browser can’t copy pictures. Download the PNG instead.");
  // Safari only allows this when the copy starts before the picture is ready.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": toPng(doc).then(({ blob }) => blob) })])
    .catch(() => { throw new Error("The browser blocked copying. Download the PNG instead."); });
}, "Copied");
byId("download-png").onclick = event => use(event.currentTarget, async doc => download((await toPng(doc)).blob, "png"), "Downloaded");
byId("download-svg").onclick = event => use(event.currentTarget, async doc => download(new Blob([toSvg(doc)], { type: "image/svg+xml" }), "svg"), "Downloaded");
document.addEventListener("pointerdown", event => { if (!event.target.closest("#use")) byId("use").open = false; });
byId("use").onkeydown = event => { if (event.key === "Escape") { byId("use").open = false; byId("use").firstElementChild.focus(); } };

// ---- Staying up to date ----

document.addEventListener("visibilitychange", async () => {
  if (!open) { if (!document.hidden && account && !byId("gallery").hidden) showGallery(); return; }
  if (document.hidden) { editor.finishText(); save(); return; }
  // Changed on another device while this tab was in the background.
  const file = open;
  if (!file.id || file.edits !== file.savedEdits || !connection.connected()) return;
  try {
    const info = await drive.info(file.id);
    if (info.modifiedTime === file.base || info.trashed) return;
    const doc = await drive.read(file.id);
    if (open !== file || file.edits !== file.savedEdits || editor.isEditing()) return;
    file.base = info.modifiedTime;
    file.title = titleOf(info);
    if (document.activeElement !== title) title.value = file.title;
    editor.replace(doc);
  } catch { /* It stays as it was. */ }
});
addEventListener("online", () => { if (open) save(); });
addEventListener("beforeunload", event => {
  editor.finishText();
  // Everything else is already kept on this device and is sent the next time it opens.
  if (open && saveState.dataset.state === "lost") event.preventDefault();
});

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    const link = document.createElement("a");
    link.href = "https://login.charlesmaus.com/#invite-request-card";
    link.textContent = "Request access on the CM Apps homepage.";
    status.append("Diagrams is invite-only. ", link);
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  return follow();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
