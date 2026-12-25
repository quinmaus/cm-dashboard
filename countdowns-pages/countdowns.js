"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const workspace = byId("workspace");
const editor = byId("editor");
const editorForm = byId("editor-form");
const fields = editorForm.elements;
const holidays = byId("holidays");
const holidaysForm = byId("holidays-form");
const checklistApp = "https://checklist.charlesmaus.com/";
let state, editing, busy = false;
// Links from Today open one countdown, such as ?item=ID.
let wanted = new URLSearchParams(location.search).get("item");

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, label, run) {
  const node = element("button", text);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.onclick = run;
  return node;
}

function icon(text) {
  const node = element("span", text, "countdowns-icon");
  node.setAttribute("aria-hidden", "true");
  return node;
}

const newLead = () => Number(cmLayout.setting("lead"));
const fullDay = day => cmCountdowns.format(day, { weekday: "short", month: "short", day: "numeric",
  ...(day.slice(0, 4) !== state.today.slice(0, 4) && { year: "numeric" }) });
const leadText = lead => lead < 0 ? "Not on Today" : lead === 366 ? "Always on Today"
  : lead === 0 ? "On Today that day" : "On Today " + lead + (lead === 1 ? " day before" : " days before");

function tile(entry) {
  const row = element("li", undefined, "card countdowns-tile");
  const [number, unit] = cmCountdowns.count(entry.left);
  const days = element("p", undefined, "countdowns-days");
  days.append(element("strong", number), unit ? " " + unit : "");
  const about = element("div");
  const when = element("p", fullDay(entry.day));
  if (entry.note) when.append(" · ", element("span", entry.note, "countdowns-note"));
  about.append(element("h3", entry.title), when,
    element("small", leadText(entry.lead)));
  row.append(icon(entry.icon), days, about, button("Edit", "Edit " + entry.title, () => openEditor(entry)));
  row.dataset.item = entry.id;
  row.classList.toggle("is-today", !entry.left);
  return row;
}

function dueRow(item) {
  const row = element("li");
  const left = cmCountdowns.between(state.today, item.day);
  const about = element("div");
  const title = element(item.source === "task" ? "a" : "strong", item.title);
  if (item.source === "task") title.href = checklistApp + "?" + new URLSearchParams({ task: item.id });
  about.append(title, element("small", fullDay(item.day) + (item.note ? " · " + item.note : "") + " · " +
    (left < 0 ? "Overdue" : [...cmCountdowns.count(left), left ? "left" : ""].join(" ").trim())));
  const followed = item.lead !== undefined;
  row.append(about);
  // There's nothing left to count down to once it's overdue.
  if (left >= 0 || followed) row.append(button(followed ? "Stop" : "Count down", (followed ? "Stop counting down to " : "Count down to ") + item.title,
    () => save("follow", { source: item.source, id: item.id, lead: followed ? null : newLead() })));
  return row;
}

function remove(entry, options) {
  if (window.confirm("Delete “" + entry.title + "”?")) save("delete", { id: entry.id }, options);
}

function pastRow(entry) {
  const row = element("li");
  const about = element("div");
  about.append(element("strong", entry.title), element("small", fullDay(entry.day) + " · " + cmCountdowns.count(entry.left).join(" ")));
  row.append(icon(entry.icon), about, button("Edit", "Edit " + entry.title, () => openEditor(entry)),
    button("Delete", "Delete " + entry.title, () => remove(entry)));
  row.dataset.item = entry.id;
  return row;
}

function render() {
  const entries = cmCountdowns.entries(state);
  const coming = entries.filter(entry => entry.left >= 0);
  // An overdue task stays with the other due dates instead of here.
  const past = entries.filter(entry => entry.left < 0 && entry.type === "own").reverse();
  byId("coming").replaceChildren(...coming.map(tile));
  byId("coming-empty").hidden = coming.length > 0;
  byId("due").replaceChildren(...[...state.due].sort((a, b) => a.day.localeCompare(b.day)).map(dueRow));
  byId("due-about").textContent = "Open work with a date from " +
    [["task", "Checklist"], ["work", "School"]].filter(([source]) => state.due.some(item => item.source === source))
      .map(([, name]) => name).join(" and ") + ". Finishing it also ends its countdown.";
  document.querySelector(".countdowns-due").hidden = !state.due.length;
  byId("past").replaceChildren(...past.map(pastRow));
  document.querySelector(".countdowns-past").hidden = !past.length;
}

// Confetti the first time this browser opens the page on the day, except for due dates.
function celebrate() {
  const key = "cm-apps.countdowns-celebrated";
  if (localStorage.getItem(key) === state.today) return;
  if (!cmCountdowns.entries(state).some(entry => !entry.left && (entry.type === "holiday" || entry.type === "own" && entry.item.kind !== "due"))) return;
  localStorage.setItem(key, state.today);
  window.cmConfetti?.rain();
}

async function save(action, value, { after, feedback = status } = {}) {
  if (busy) return false;
  busy = true;
  workspace.inert = editorForm.inert = holidaysForm.inert = true;
  feedback.textContent = "";
  try {
    state = await cmSession.request("countdowns-" + action, value);
    after?.();
    render();
    if (action === "list") celebrate();
    return true;
  } catch (error) {
    feedback.textContent = error.message;
    return false;
  } finally {
    workspace.inert = editorForm.inert = holidaysForm.inert = false;
    busy = false;
  }
}

// Birthdays and anniversaries can leave the year out, so they have a month and a day instead of a date picker.
const byMonth = () => ["birthday", "anniversary"].includes(fields.kind.value);

function showKind() {
  const month = byMonth();
  byId("editor-yearly").hidden = byId("editor-yearly").disabled = !month;
  byId("editor-day").hidden = byId("editor-repeat").hidden = month;
  fields.day.disabled = month;
  fields.year.setAttribute("aria-label", fields.kind.value === "birthday" ? "Birth year, optional" : "Year it started, optional");
  fields.title.placeholder = { birthday: "Mom’s birthday", anniversary: "Our anniversary", trip: "Beach trip",
    due: "Library books", other: "Concert" }[fields.kind.value];
}

function openEditor(entry) {
  editing = entry;
  editorForm.reset();
  byId("editor-status").textContent = "";
  const own = !entry || entry.type === "own";
  byId("editor-own").hidden = !own;
  for (const control of byId("editor-own").querySelectorAll("input, select")) control.disabled = !own;
  byId("editor-heading").textContent = !entry ? "Add countdown" : own ? "Edit countdown" : entry.title;
  byId("editor-about").hidden = own;
  byId("editor-about").textContent = own ? "" : entry.type === "holiday" ? "The date updates every year."
    : "The date comes from " + (entry.type === "task" ? "Checklist" : "School") + ".";
  byId("editor-delete").hidden = !entry;
  byId("editor-delete").textContent = own ? "Delete" : "Stop";
  fields.lead.value = entry ? entry.lead : newLead();
  if (own) {
    const item = entry?.item;
    const day = item?.day || state.today;
    fields.kind.value = item?.kind || "birthday";
    fields.title.value = item?.title || "";
    fields.month.value = Number(day.slice(5, 7));
    fields.date.value = item ? Number(day.slice(8)) : "";
    fields.year.value = item && !item.noYear ? day.slice(0, 4) : "";
    fields.day.value = item ? day : "";
    fields.yearly.checked = item?.yearly === true;
    showKind();
  }
  editor.showModal();
  if (!entry) fields.title.focus();
}

function ownValue() {
  const value = { id: editing?.id || newId, kind: fields.kind.value, title: fields.title.value, lead: Number(fields.lead.value) };
  if (!byMonth()) return { ...value, day: fields.day.value, yearly: fields.yearly.checked };
  // 2000 is a leap year, so February 29 works without a year.
  const year = fields.year.value || "2000";
  const day = [year, fields.month.value.padStart(2, "0"), fields.date.value.padStart(2, "0")].join("-");
  const real = new Date(day + "T00:00:00Z");
  if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== day) throw new Error("That month doesn’t have that day. Check the date.");
  return { ...value, day, yearly: true, noYear: !fields.year.value };
}

// Kept until it is saved, so trying again after a lost reply doesn't add it twice.
let newId = crypto.randomUUID();
const inEditor = { after: () => { editor.close(); newId = crypto.randomUUID(); }, feedback: byId("editor-status") };
fields.kind.onchange = showKind;
fields.month.append(...Array.from({ length: 12 }, (_, index) =>
  new Option(cmCountdowns.format("2000-" + String(index + 1).padStart(2, "0") + "-01", { month: "long" }), index + 1)));
byId("add").onclick = () => openEditor();
byId("editor-cancel").onclick = () => editor.close();
editorForm.onsubmit = event => {
  event.preventDefault();
  const lead = Number(fields.lead.value);
  if (editing?.type === "holiday") return void save("holiday", { id: editing.id, lead }, inEditor);
  if (editing && editing.type !== "own") return void save("follow", { source: editing.type, id: editing.id, lead }, inEditor);
  try { save("save", ownValue(), inEditor); }
  catch (error) { byId("editor-status").textContent = error.message; }
};
byId("editor-delete").onclick = () => {
  if (editing.type === "holiday") save("holiday", { id: editing.id, lead: null }, inEditor);
  else if (editing.type !== "own") save("follow", { source: editing.type, id: editing.id, lead: null }, inEditor);
  else remove(editing, inEditor);
};

byId("choose-holidays").onclick = () => {
  byId("holidays-status").textContent = "";
  // One without a known date can't be counted down to.
  const dated = Object.entries(cmCountdowns.holidays).map(([id, holiday]) => ({ ...holiday, id, day: cmCountdowns.holidayDay(id, state.today) }))
    .filter(({ id, day }) => day || Object.hasOwn(state.holidays, id)).sort((a, b) => a.day.localeCompare(b.day));
  byId("holiday-list").replaceChildren(...dated.map(({ id, title, icon: symbol, day, note }) => {
    const row = element("li");
    const label = element("label");
    const box = Object.assign(element("input"), { type: "checkbox", name: "holiday", value: id, checked: Object.hasOwn(state.holidays, id) });
    const about = element("span");
    about.append(title, " ", element("small", (day ? fullDay(day) : "Date not known yet") + (note ? " · " + note : "")));
    label.append(box, icon(symbol), about);
    row.append(label);
    return row;
  }));
  holidays.showModal();
};
byId("holidays-cancel").onclick = () => holidays.close();
holidaysForm.onsubmit = event => {
  event.preventDefault();
  save("holidays", { chosen: new FormData(holidaysForm).getAll("holiday"), lead: newLead() },
    { after: () => holidays.close(), feedback: byId("holidays-status") });
};
for (const dialog of [editor, holidays]) dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });

function showWanted() {
  const row = wanted && document.querySelector('[data-item="' + CSS.escape(wanted) + '"]');
  wanted = null;
  if (!row) return;
  row.classList.add("is-wanted");
  row.scrollIntoView({ block: "center" });
}

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  if (!session) { byId("sign-in").hidden = false; return; }
  byId("sign-out").hidden = false;
  // Coming back tries again after a failed load, and moves the days along after midnight.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !editor.open && !holidays.open) save("list").then(done => { if (done) workspace.hidden = false; });
  });
  if (!await save("list")) return;
  workspace.hidden = false;
  showWanted();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
