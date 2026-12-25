import { bibliography, inText, styles, types, dateParts, doiOf, html, text } from "./cite.js";
import { active, load, merge, NeedsDrive, newId, save } from "./library.js";
import { isbnOf, lookUp, recognize } from "./lookup.js";

const byId = id => document.getElementById(id);
const { cmSession, cmLayout } = window;
const styleKey = "cm-citations.style", projectKey = "cm-citations.project";
const editor = byId("editor"), form = byId("editor-form");
const projectEditor = byId("project-editor"), projectForm = byId("project-form");
let model = { projects: [], sources: [] };
let editing = null;
let projectAction = null;
let project = "", style = "apa";

function el(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function button(label, run, className) {
  const node = el("button", label, className);
  node.type = "button";
  node.onclick = run;
  return node;
}
const remembered = key => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* It still applies now. */ } };

function draw(node, runs) {
  node.replaceChildren(...runs.map(({ text, italic }) => italic ? el("i", text) : document.createTextNode(text)));
}

// ---- Saving ----

async function store(changes) {
  const stamped = Date.now();
  for (const item of [...(changes.projects || []), ...(changes.sources || [])]) item.updated = Math.max(stamped, (item.updated || 0) + 1);
  model = await save(changes);
  render();
}

async function work(control, status, run, message = "Saving…") {
  control.disabled = true;
  status.textContent = message;
  try { await run(); return true; }
  catch (error) {
    status.textContent = error.message;
    if (error instanceof NeedsDrive) byId("connect").hidden = false;
    return false;
  } finally { control.disabled = false; }
}

// ---- The list ----

const sources = () => active(model.sources);
const projects = () => active(model.projects).sort((a, b) => a.name.localeCompare(b.name));
const inProject = () => sources().filter(source => !project || (source.projects || []).includes(project));
const names = list => (list || []).map(person => person.literal || person.given + " " + person.family).join(" ");
const searchable = source => [source.title, names(source.authors), names(source.editors), source.container, source.publisher, source.date, source.notes, source.url, source.doi]
  .filter(Boolean).join(" ").toLowerCase();
function shown() {
  const words = byId("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return inProject().filter(source => words.every(word => searchable(source).includes(word)));
}

async function copy(runsList, message) {
  const status = byId("list-status");
  const paragraphs = runsList.map(runs => '<p style="margin:0 0 0 .5in;text-indent:-.5in">' + html(runs) + "</p>").join("");
  const markup = runsList.length === 1 ? html(runsList[0]) : paragraphs;
  const words = runsList.map(text).join("\n");
  try {
    if (window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([markup], { type: "text/html" }), "text/plain": new Blob([words], { type: "text/plain" }) })]);
    } else await navigator.clipboard.writeText(words);
    status.textContent = message;
  } catch { status.textContent = "Your browser didn’t allow copying. Select the text and copy it instead."; }
}

function row(source, runs, all) {
  const item = el("li");
  item.dataset.id = source.id;
  const entry = el("p", undefined, "cite-entry");
  draw(entry, runs);
  const actions = el("div", undefined, "cite-actions");
  actions.append(
    button("Copy", () => copy([runs], "Copied the " + styles[style].name + " entry.")),
    button("Copy in-text", () => { const cited = inText([source.id], style, all); copy([cited], "Copied " + text(cited)); }),
    button("Edit", () => edit(source)));
  const href = doiOf(source.doi) ? "https://doi.org/" + doiOf(source.doi) : source.url;
  if (/^https?:\/\//i.test(href || "")) {
    const link = el("a", "Open");
    Object.assign(link, { href, target: "_blank", rel: "noopener noreferrer" });
    actions.append(link);
  }
  item.append(el("span", types[source.type]?.name || "Source", "cite-kind"), entry);
  if (source.notes) item.append(el("p", source.notes, "cite-notes"));
  item.append(actions);
  return item;
}

function render() {
  const select = byId("project");
  if (project && !projects().some(({ id }) => id === project)) project = "";
  select.replaceChildren(new Option("All sources", ""), ...projects().map(({ id, name }) => new Option(name, id)));
  select.value = project;
  byId("project-rename").hidden = byId("project-delete").hidden = !project;
  byId("style").value = style;
  // Letters such as 2013a depend on everything in the project, not just on what matches the search.
  const all = inProject(), list = new Set(shown().map(({ id }) => id));
  const found = new Map(all.map(source => [source.id, source]));
  const rows = bibliography(all, style).filter(({ id }) => list.has(id)).map(({ id, runs }) => row(found.get(id), runs, all));
  byId("items").replaceChildren(...rows);
  if (!rows.length) {
    byId("items").append(el("li", all.length ? "No sources match your search." : project ? "No sources in this project yet. Add one above." : "No sources yet. Paste a link above to add your first one.", "cite-empty"));
  }
  byId("copy-all").disabled = !all.length;
  byId("sources-heading").textContent = all.length ? "Sources (" + all.length + ")" : "Sources";
}

// ---- The source editor ----

function personRow(group, person = {}) {
  const line = el("div", undefined, "cite-person");
  const field = (name, label, value) => {
    const input = Object.assign(el("input"), { name, value: value || "", maxLength: 200 });
    input.setAttribute("aria-label", label);
    input.placeholder = label;
    return input;
  };
  if (person.literal !== undefined) line.append(field("literal", "Organization", person.literal));
  else line.append(field("given", "First name", person.given), field("family", "Last name", person.family));
  const remove = button("×", () => { line.remove(); preview(); }, "cite-remove");
  remove.setAttribute("aria-label", "Remove this name");
  line.append(remove);
  group.querySelector(".cite-actions").before(line);
  return line;
}

function setPeople(id, list) {
  const group = byId(id);
  group.querySelectorAll(".cite-person, .cite-actions").forEach(node => node.remove());
  const actions = el("div", undefined, "cite-actions");
  const add = person => personRow(group, person).querySelector("input").focus();
  actions.append(button("Add person", () => add({})), button("Add organization", () => add({ literal: "" })));
  group.append(actions);
  for (const person of list?.length ? list : id === "authors" ? [{}] : []) personRow(group, person);
}

function readPeople(id) {
  return [...byId(id).querySelectorAll(".cite-person")].map(line => {
    const value = name => line.querySelector('[name="' + name + '"]')?.value.trim() || "";
    if (line.querySelector('[name="literal"]')) return { literal: value("literal") };
    // A single name, such as Plato, has no first name.
    return value("family") ? { given: value("given"), family: value("family") } : { literal: value("given") };
  }).filter(person => person.literal || person.family);
}

let values = {};
function keepValues() {
  for (const input of byId("fields").querySelectorAll("input")) values[input.name] = input.value.trim();
}
function drawFields() {
  const fields = types[form.elements.type.value].fields;
  byId("fields").replaceChildren(...Object.entries(fields).filter(([name]) => name !== "editors").map(([name, label]) => {
    const wrap = el("label", label + " ");
    const input = Object.assign(el("input"), { name, maxLength: name === "url" ? 2000 : 300 });
    if (name === "accessed") input.type = "date";
    if (name === "url") input.type = "url";
    input.value = values[name] || "";
    wrap.append(input);
    return wrap;
  }));
  byId("editors").hidden = !fields.editors;
}

function readForm() {
  keepValues();
  const { type, title, year, month, day, notes } = form.elements;
  const date = year.value.trim() + (year.value.trim() && month.value ? "-" + month.value + (day.value.trim() ? "-" + day.value.trim().padStart(2, "0") : "") : "");
  return { ...editing, ...values, type: type.value, title: title.value.trim(), authors: readPeople("authors"), editors: readPeople("editors"), date, notes: notes.value.trim(),
    projects: [...byId("in-projects").querySelectorAll("input:checked")].map(input => input.value) };
}

function preview() {
  byId("title-hint").hidden = style !== "apa";
  byId("preview-name").textContent = styles[style].name + " preview";
  draw(byId("preview"), bibliography([readForm()], style)[0].runs);
}

function edit(source, note = "") {
  editing = source;
  const saved = sources().some(({ id }) => id === source.id);
  byId("editor-heading").textContent = saved ? "Edit source" : "New source";
  byId("editor-note").textContent = note;
  byId("editor-status").textContent = "";
  byId("delete").hidden = !saved;
  values = Object.fromEntries(["container", "publisher", "edition", "volume", "issue", "pages", "number", "url", "doi", "isbn", "accessed"].map(name => [name, source[name] || ""]));
  const { type, title, year, month, day, notes } = form.elements;
  type.value = types[source.type] ? source.type : "website";
  title.value = source.title || "";
  notes.value = source.notes || "";
  const date = dateParts(source.date);
  year.value = date?.year || "";
  month.value = date?.month ? String(date.month).padStart(2, "0") : "";
  day.value = date?.day || "";
  setPeople("authors", source.authors);
  setPeople("editors", source.editors);
  drawFields();
  const boxes = projects().map(({ id, name }) => {
    const label = el("label", undefined, "cite-check");
    label.append(Object.assign(el("input"), { type: "checkbox", value: id, checked: (source.projects || []).includes(id) }), " " + name);
    return label;
  });
  byId("in-projects").replaceChildren(el("legend", "Projects"), ...boxes);
  byId("in-projects").hidden = !boxes.length;
  preview();
  editor.showModal();
  editor.scrollTop = 0;
  if (!source.title) title.focus();
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
};
const blank = () => ({ id: newId(), type: "website", projects: project ? [project] : [], accessed: today() });

// The same link, DOI or ISBN again opens the source that's already there.
const plainLink = url => (url || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/[#].*$/, "").replace(/\/$/, "").toLowerCase();
const known = ({ kind, id }) => sources().find(source => kind === "doi" ? doiOf(source.doi).toLowerCase() === id.toLowerCase()
  : kind === "isbn" ? isbnOf(source.isbn || "") === id && source.type === "book" : kind === "url" && plainLink(source.url) === plainLink(id));

byId("add-form").onsubmit = event => {
  event.preventDefault();
  const input = event.currentTarget.elements.find, status = byId("add-status");
  if (!input.value.trim()) { status.textContent = "Paste a web link, a DOI or an ISBN first."; return; }
  const found = recognize(input.value);
  if (!found) { status.textContent = "That doesn’t look like a web link, DOI or ISBN. Check it, or choose Type it in."; return; }
  const existing = known(found);
  if (existing) {
    input.value = status.textContent = "";
    edit(existing, "You already have this source.");
    return;
  }
  work(event.submitter || event.currentTarget.querySelector("button"), status, async () => {
    let details, note = "Check these details against the source. Lookups can miss things, such as an author or the date.";
    try { details = await lookUp(found); }
    catch (error) {
      details = { type: { doi: "journal", isbn: "book", pmid: "journal", url: "website" }[found.kind], ...(found.kind !== "pmid" && { [found.kind]: found.id }) };
      note = error.message;
    }
    input.value = status.textContent = "";
    edit({ ...blank(), ...details }, note);
  }, "Finding details…");
};
byId("add-blank").onclick = () => edit(blank());

form.elements.type.append(...Object.entries(types).map(([id, { name }]) => new Option(name, id)));
form.elements.month.append(new Option("", ""), ...Array.from({ length: 12 }, (_, index) =>
  new Option(new Date(2000, index, 1).toLocaleDateString("en-US", { month: "long" }), String(index + 1).padStart(2, "0"))));
form.elements.type.onchange = () => { keepValues(); drawFields(); preview(); };
form.oninput = preview;
form.onsubmit = event => {
  event.preventDefault();
  const source = readForm();
  if (!source.title) { byId("editor-status").textContent = "Add a title."; return; }
  if (source.date && source.date.length === 10 && new Date(source.date + "T00:00:00Z").toISOString().slice(0, 10) !== source.date) {
    byId("editor-status").textContent = "That month doesn’t have that many days."; return;
  }
  work(event.submitter || form.querySelector("button.primary"), byId("editor-status"), async () => {
    await store({ sources: [source] });
    editor.close();
    byId("list-status").textContent = "Saved “" + source.title + "”.";
  });
};
byId("cancel").onclick = () => editor.close();
byId("delete").onclick = event => {
  const source = editing;
  work(event.currentTarget, byId("editor-status"), async () => {
    await store({ sources: [{ ...source, deleted: true }] });
    editor.close();
    const status = byId("list-status");
    status.replaceChildren("Deleted “" + source.title + "”. ", button("Undo", undo =>
      work(undo.currentTarget, status, async () => {
        const removed = model.sources.find(({ id }) => id === source.id);
        await store({ sources: [{ ...source, updated: removed?.updated, deleted: false }] });
        status.textContent = "Restored “" + source.title + "”.";
      })));
  }, "Deleting…");
};

// ---- Projects ----

function openProject(kind) {
  const current = projects().find(({ id }) => id === project);
  projectAction = { kind, current };
  byId("project-heading").textContent = { create: "New project", rename: "Rename project", remove: "Delete " + (current?.name || "project") + "?" }[kind];
  byId("project-name").hidden = kind === "remove";
  projectForm.elements.name.required = kind !== "remove";
  projectForm.elements.name.value = kind === "rename" ? current.name : "";
  byId("project-text").textContent = kind === "remove" ? "Its sources stay in All sources." : "";
  byId("project-status").textContent = "";
  projectForm.querySelector("button").textContent = kind === "remove" ? "Delete project" : "Save";
  projectEditor.showModal();
}
byId("project-new").onclick = () => openProject("create");
byId("project-rename").onclick = () => openProject("rename");
byId("project-delete").onclick = () => openProject("remove");
byId("project-cancel").onclick = () => projectEditor.close();
projectForm.onsubmit = event => {
  event.preventDefault();
  const { kind, current } = projectAction;
  const name = projectForm.elements.name.value.trim();
  if (kind !== "remove" && !name) { byId("project-status").textContent = "Give the project a name."; return; }
  work(event.submitter || projectForm.querySelector("button"), byId("project-status"), async () => {
    const next = kind === "create" ? { id: newId(), name } : kind === "rename" ? { ...current, name } : { ...current, deleted: true };
    if (kind === "create") model = merge(model, { projects: [{ ...next, updated: Date.now() }] });
    if (kind === "create") project = next.id;
    await store({ projects: [next] });
    remember(projectKey, project);
    projectEditor.close();
  });
};

// ---- Controls ----

byId("project").onchange = event => { project = event.currentTarget.value; remember(projectKey, project); render(); };
byId("style").append(...Object.entries(styles).map(([id, { name, edition }]) => new Option(name + " " + edition, id)));
byId("style").onchange = event => { style = event.currentTarget.value; remember(styleKey, style); render(); };
byId("search").oninput = render;
byId("copy-all").onclick = () => {
  const entries = bibliography(inProject(), style).map(({ runs }) => runs);
  copy(entries, "Copied " + entries.length + (entries.length === 1 ? " entry" : " entries") + " in " + styles[style].name + " style.");
};
// The admin's choice of style applies until the person picks their own.
style = Object.hasOwn(styles, remembered(styleKey)) ? remembered(styleKey) : "apa";
if (!Object.hasOwn(styles, remembered(styleKey))) {
  cmLayout.follow("style", value => { if (!remembered(styleKey) && Object.hasOwn(styles, value)) { style = value; render(); } }, { opening: true });
}
project = remembered(projectKey) || "";

// ---- Signing in ----

const status = byId("status");
async function open() {
  status.textContent = "Loading your sources…";
  model = await load();
  byId("connect").hidden = true;
  status.textContent = "";
  render();
  byId("workspace").hidden = false;
}
byId("connect").onclick = event => work(event.currentTarget, status, async () => {
  await cmSession.allowGoogle("drive");
  await open();
}, "Waiting for Google…");
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
const invitation = label => Object.assign(el("a", label), { href: "https://login.charlesmaus.com/#invite-request-card" });
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Citations is invite-only. ", invitation("Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  try { await open(); }
  catch (error) {
    status.textContent = error.message;
    byId("connect").hidden = !(error instanceof NeedsDrive);
    if (!(error instanceof NeedsDrive)) status.append(" ", button("Try again", () => location.reload()));
  }
}).catch(error => {
  status.replaceChildren(error.message, " ", invitation("CM Apps homepage"));
  byId("sign-in").hidden = false;
});
