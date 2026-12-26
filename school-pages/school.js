"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const kinds = { homework: "Homework", reading: "Reading", quiz: "Quiz", test: "Test", project: "Project", other: "Other" };
const colors = { green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red", orange: "Orange", gold: "Gold", gray: "Gray" };
const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const query = new URLSearchParams(location.search);
let requested = query.get("work");
let selected = query.get("class") || "";
let kindFilter = "";
let showDone = false;
let model, submit, remove, saving = false;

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

function link(href, text) {
  const anchor = el("a", text);
  anchor.href = href;
  return anchor;
}

function field(parent, name, text, type, value = "", attributes = {}) {
  const label = el("label", text);
  const control = el(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") control.type = type;
  Object.assign(control, { name, value: value ?? "" }, attributes);
  label.append(control);
  parent.append(label);
  return control;
}

function select(parent, name, text, choices, value) {
  const label = el("label", text);
  const control = el("select");
  control.name = name;
  for (const [key, title] of choices) control.add(new Option(title, key));
  if (value !== undefined) control.value = value;
  if (control.selectedIndex < 0) control.selectedIndex = 0;
  label.append(control);
  parent.append(label);
  return control;
}

function check(parent, name, text, checked, value = "on") {
  const label = el("label", undefined, "school-check");
  const control = el("input");
  Object.assign(control, { type: "checkbox", name, value, checked });
  label.append(control, text);
  parent.append(label);
  return control;
}

function row(parent) {
  const node = el("div", undefined, "school-fields");
  parent.append(node);
  return node;
}

function dayPicker(name, legend, chosen) {
  const group = el("fieldset", undefined, "school-days");
  group.append(el("legend", legend));
  dayNames.forEach((title, day) => check(group, name, title, chosen.includes(day), String(day)));
  return group;
}

const pickedDays = name => new FormData(form).getAll(name).map(Number);
const current = () => model.classes.filter(item => !item.archived);
const find = id => model.classes.find(item => item.id === id);
const classChoices = keep => model.classes.filter(item => !item.archived || item.id === keep).map(item => [item.id, item.name]);
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);

function show(title, inputs, handler, options = {}) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  byId("save").textContent = options.save || "Save";
  fields.replaceChildren();
  submit = handler;
  remove = options.remove;
  byId("delete").hidden = !remove;
  byId("delete").textContent = "Delete";
  byId("delete").removeAttribute("data-sure");
  inputs();
  editor.showModal();
  (fields.querySelector("[autofocus]") || fields.querySelector("input,select,textarea"))?.focus();
}

// Puts the classes that a request changed into the page.
function merge({ classes = [], deleted }) {
  const changed = new Map(classes.map(item => [item.id, item]));
  model.classes = [...model.classes.filter(item => item.id !== deleted && !changed.has(item.id)), ...changed.values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  render();
}

function editClass(item) {
  const id = item?.id || crypto.randomUUID();
  show(item ? "Edit class" : "Add a class", () => {
    field(fields, "name", "Class name", "text", item?.name, { required: true, maxLength: 80, placeholder: "Biology" });
    const people = row(fields);
    field(people, "teacher", "Teacher", "text", item?.teacher, { maxLength: 80 });
    field(people, "room", "Room", "text", item?.room, { maxLength: 80 });
    fields.append(dayPicker("days", "Meets on", item?.days || []));
    const times = row(fields);
    field(times, "start", "Starts", "time", item?.start);
    field(times, "end", "Ends", "time", item?.end);
    const extras = row(fields);
    field(extras, "term", "Term", "text", item?.term, { maxLength: 40, placeholder: "Spring" });
    const unused = Object.keys(colors).find(color => !model.classes.some(other => other.color === color)) || "green";
    select(extras, "color", "Color", Object.entries(colors), item?.color || unused);
    const weights = el("details");
    weights.open = Boolean(item && Object.keys(item.weights).length);
    weights.append(el("summary", "Grade weights (optional)"),
      el("p", "How much each type counts, such as Homework 30 and Test 70. Leave them all empty to count every point equally."));
    const group = row(weights);
    for (const [kind, name] of Object.entries(kinds)) {
      field(group, "weight-" + kind, name + " %", "number", item?.weights[kind], { min: "0", max: "100", step: "any" });
    }
    fields.append(weights);
    if (item) check(fields, "archived", "This class is over (moves it to Past classes)", item.archived);
  }, async value => {
    const weights = Object.fromEntries(Object.keys(kinds).filter(kind => value["weight-" + kind])
      .map(kind => [kind, Number(value["weight-" + kind])]));
    merge(await cmSession.request("school-class-save", { classId: id, revision: item?.revision, name: value.name, teacher: value.teacher,
      room: value.room, term: value.term, color: value.color, days: pickedDays("days"), start: value.start, end: value.end,
      weights, archived: value.archived === "on" }));
  }, { remove: item && { sure: "Delete the class and all its work?", run: async () => {
    const result = await cmSession.request("school-class-delete", { classId: id, revision: item.revision });
    if (selected === id) choose("");
    merge(result);
  } } });
}

function editWork(item, from) {
  if (!item && !current().length) return editClass();
  const id = item?.id || newId();
  show(item ? "Edit work" : "Add work", () => {
    field(fields, "title", "What is it?", "text", item?.title, { required: true, maxLength: 160 });
    const first = row(fields);
    select(first, "classId", "Class", classChoices(from), from || selected);
    select(first, "kind", "Type", Object.entries(kinds), item?.kind || cmLayout.setting("kind"));
    field(first, "due", "Due", "date", item ? item.due : model.today);
    const marks = row(fields);
    const score = field(marks, "score", "Score", "number", item?.score, { min: "0", step: "any" });
    const points = field(marks, "points", "Out of", "number", item?.points, { min: "0", step: "any" });
    field(fields, "notes", "Notes", "textarea", item?.notes, { maxLength: 300, rows: 3 });
    const done = check(fields, "done", "Finished", item?.done || false);
    score.oninput = () => {
      points.required = Boolean(score.value);
      if (score.value) done.checked = true;
    };
    points.required = Boolean(score.value);
  }, async value => {
    const number = text => text === "" ? null : Number(text);
    merge(await cmSession.request("school-work-save", { classId: value.classId, fromClass: from, work: [{ id, kind: value.kind,
      title: value.title, due: value.due, done: value.done === "on", score: number(value.score), points: number(value.points), notes: value.notes }] }));
  }, { remove: item && { sure: "Delete this?", run: async () => merge(await cmSession.request("school-work-delete", { classId: from, id })) } });
}

function planReadings() {
  if (!current().length) return editClass();
  const preview = el("ol", undefined, "school-preview");
  const methods = { paste: el("div", undefined, "school-method"), count: el("div", undefined, "school-method") };
  let method = "paste";
  let shown = "";
  const inputs = () => JSON.stringify([method, ...new FormData(form)].filter(entry => !["plan-title", "plan-due", "classId", "kind"].includes(entry[0])));

  function build() {
    const value = Object.fromEntries(new FormData(form));
    const items = method === "paste" ? cmSchool.parse(value.list, model.today)
      : cmSchool.spread({ label: value.label.trim() || "Chapter", from: Number(value.from), to: Number(value.to),
        size: Number(value.size), start: value.start || model.today, days: pickedDays("plan-days") });
    if (!items.length) {
      throw new Error(method === "paste" ? "Paste or type at least one reading." : "Choose at least one day, and a last number that isn’t before the first.");
    }
    if (items.length > 60) throw new Error("That’s " + items.length + " readings. Add up to 60 at a time.");
    preview.replaceChildren(...items.map(item => {
      const line = el("li");
      const day = Object.assign(el("input"), { type: "date", name: "plan-due", value: item.due });
      const title = Object.assign(el("input"), { type: "text", name: "plan-title", value: item.title, required: true, maxLength: 160 });
      day.setAttribute("aria-label", "Due date for " + item.title);
      title.setAttribute("aria-label", "Reading");
      const away = button("Remove", () => { line.remove(); label(); });
      away.setAttribute("aria-label", "Remove " + item.title);
      line.append(day, title, away);
      return line;
    }));
    shown = inputs();
    const undated = items.filter(item => !item.due).length;
    byId("editor-status").textContent = "Check the dates, then add them." +
      (undated ? " " + undated + (undated === 1 ? " has" : " have") + " no date yet." : "");
    label();
  }

  const label = () => {
    const count = preview.children.length;
    byId("save").textContent = count ? "Add " + count + (count === 1 ? " reading" : " readings") : "Show the schedule";
  };

  show("Reading schedule", () => {
    const first = row(fields);
    const classes = select(first, "classId", "Class", classChoices(), selected);
    select(first, "kind", "Type", Object.entries(kinds), "reading");
    const tabs = el("div", undefined, "school-switch");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "How to make the schedule");
    const choices = [["paste", "Paste a list"], ["count", "Count through chapters"]].map(([key, title]) =>
      button(title, () => { method = key; draw(); }));
    tabs.append(...choices);
    fields.append(tabs, ...Object.values(methods), preview);
    field(methods.paste, "list", "One reading per line, with its date", "textarea", "", { rows: 7, maxLength: 9000,
      placeholder: "Jan 12  Chapter 1\nJan 14  Chapter 2, pages 30–52\n1/19 Chapter 3" });
    const range = row(methods.count);
    field(range, "label", "Read", "text", "Chapter", { maxLength: 60 });
    field(range, "from", "From", "number", 1, { min: "1", max: "9999" });
    field(range, "to", "To", "number", 10, { min: "1", max: "9999" });
    field(range, "size", "Each time", "number", 1, { min: "1", max: "999" });
    field(range, "start", "Starting", "date", model.today);
    methods.count.append(dayPicker("plan-days", "Due on", find(classes.value)?.days || []));
    function draw() {
      Object.entries(methods).forEach(([key, node]) => { node.hidden = key !== method; });
      choices.forEach((control, index) => control.setAttribute("aria-pressed", String((index === 1) === (method === "count"))));
      stale();
    }
    // A schedule that no longer matches what was typed is dropped, so an old one is never added.
    function stale() {
      if (!preview.children.length || shown === inputs()) return;
      preview.replaceChildren();
      byId("editor-status").textContent = "";
      label();
    }
    for (const node of Object.values(methods)) node.oninput = stale;
    draw();
    label();
  }, async value => {
    if (!preview.children.length) {
      build();
      return false;
    }
    const data = new FormData(form);
    const days = data.getAll("plan-due");
    const work = data.getAll("plan-title").map((title, index) =>
      ({ id: newId(), kind: value.kind, title, due: days[index], done: false, score: null, points: null, notes: "" }));
    merge(await cmSession.request("school-work-save", { classId: value.classId, work }));
  }, { save: "Show the schedule" });
}

async function moveTasks() {
  if (!current().length) return editClass();
  status.textContent = "Loading Checklist…";
  const { tasks } = await cmSession.request("school-tasks");
  status.textContent = tasks.length ? "" : "Checklist has no open tasks to move.";
  if (!tasks.length) return;
  const reading = /\b(read|reading|readings|chapters?|ch\.?|pages?|pp?\.)(?!\w)/i;
  show("Move tasks from Checklist", () => {
    fields.append(el("p", "These leave Checklist and become work in School, so you only keep them in one place."));
    const first = row(fields);
    select(first, "classId", "Class", classChoices(), selected);
    select(first, "kind", "Type", Object.entries(kinds), "reading");
    const group = el("fieldset", undefined, "school-tasks");
    group.append(el("legend", "Tasks"));
    for (const task of tasks) {
      check(group, "task", task.title + (task.due ? " · " + cmCalendar.short(task.due) : ""), reading.test(task.title), task.id);
    }
    fields.append(group);
  }, async value => {
    const chosen = new FormData(form).getAll("task");
    if (!chosen.length) throw new Error("Choose at least one task.");
    if (chosen.length > 60) throw new Error("Move up to 60 tasks at a time.");
    merge(await cmSession.request("school-import", { classId: value.classId, kind: value.kind, tasks: chosen }));
    status.textContent = chosen.length === 1 ? "Moved 1 task from Checklist." : "Moved " + chosen.length + " tasks from Checklist.";
  }, { save: "Move to School" });
}

async function finish(item, work, control) {
  const done = control.checked;
  if (saving) { control.checked = !done; return; }
  control.disabled = saving = true;
  try {
    const result = await cmSession.request("school-work-done", { classId: item.id, id: work.id, done });
    status.textContent = "";
    merge(result);
  } catch (error) {
    control.checked = !done;
    status.textContent = error.message;
  } finally {
    saving = control.disabled = false;
  }
}

function clock(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours % 12 || 12) + (minutes ? ":" + String(minutes).padStart(2, "0") : "") + (hours < 12 ? " AM" : " PM");
}

const times = item => item.start ? clock(item.start) + (item.end ? "–" + clock(item.end) : "") : "";
const meets = item => [item.days.map(day => dayNames[day]).join(", "), times(item)].filter(Boolean).join(" ");
const percent = value => (Math.round(value * 10) / 10) + "%";
function gradeText(item) {
  const mode = cmLayout.setting("grades");
  const { percent: value } = cmSchool.grade(item);
  if (mode === "hidden" || value === null) return "";
  return percent(value) + (mode === "letter" ? " " + cmSchool.letter(value) : "");
}

function choose(id) {
  selected = id;
  const url = new URL(location.href);
  url.search = id ? "?" + new URLSearchParams({ class: id }) : "";
  history.replaceState(history.state, "", url);
}

function dot(color) {
  const node = el("span", undefined, "school-dot");
  node.dataset.color = color;
  node.setAttribute("aria-hidden", "true");
  return node;
}

function dueText(work) {
  if (!work.due) return "No date";
  const days = Math.round((Date.parse(work.due) - Date.parse(model.today)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return cmCalendar.format(work.due, { weekday: "short", month: "short", day: "numeric",
    ...(work.due.slice(0, 4) !== model.today.slice(0, 4) && Math.abs(days) > 180 ? { year: "numeric" } : {}) });
}

function workRow({ item, work }) {
  const line = el("li");
  line.id = "work-" + work.id;
  const tick = Object.assign(el("input"), { type: "checkbox", checked: work.done });
  tick.setAttribute("aria-label", "Finished: " + work.title);
  tick.onchange = () => finish(item, work, tick);
  const about = el("p", undefined, "school-about");
  if (!selected) about.append(dot(item.color), item.name + " · ");
  about.append(kinds[work.kind]);
  if (work.score !== null && cmLayout.setting("grades") !== "hidden") {
    about.append(" · " + work.score + "/" + work.points + " (" + percent(work.score / work.points * 100) + ")");
  }
  const text = el("div");
  text.append(button(work.title, () => editWork(work, item.id), "school-title"), about);
  if (work.notes) text.append(el("p", work.notes, "school-notes"));
  const late = !work.done && work.due && work.due < model.today;
  const due = el("span", (late ? "Overdue · " : "") + dueText(work), "school-due");
  if (late) line.classList.add("overdue");
  if (work.done) line.classList.add("done");
  line.append(tick, text, due);
  return line;
}

function group(title, entries, folded) {
  if (!entries.length) return [];
  const list = el("ul", undefined, "school-list");
  list.append(...entries.map(workRow));
  if (folded === undefined) return [el("h3", title), list];
  const details = el("details");
  details.open = !folded;
  details.dataset.group = title;
  details.append(el("summary", title + " (" + entries.length + ")"), list);
  return [details];
}

function classSummary(item) {
  const box = el("div", undefined, "school-class-details");
  const facts = [item.teacher, item.room, meets(item), item.term].filter(Boolean).join(" · ");
  if (facts) box.append(el("p", facts));
  const { percent: total, kinds: parts, weighted } = cmSchool.grade(item);
  if (cmLayout.setting("grades") !== "hidden") {
    if (parts.length) {
      const table = el("table");
      const head = el("tr");
      head.append(...["Type", "Points", "Grade", ...(weighted ? ["Weight"] : [])].map(text => Object.assign(el("th", text), { scope: "col" })));
      table.append(head, ...parts.map(part => {
        const line = el("tr");
        line.append(el("td", kinds[part.kind]), el("td", Math.round(part.score * 100) / 100 + "/" + Math.round(part.points * 100) / 100), el("td", percent(part.percent)),
          ...(weighted ? [el("td", part.weight ? part.weight + "%" : "Not counted")] : []));
        return line;
      }));
      box.append(el("p", total === null ? "No grade yet" : "Current grade: " + gradeText(item), "school-grade"), table);
    } else box.append(el("p", "No grades yet. Open a piece of work to add its score."));
  }
  const controls = el("div", undefined, "school-actions");
  controls.append(button("Edit class", () => editClass(item)), button("Show every class", () => { choose(""); render(); }));
  box.append(controls);
  return box;
}

function workBlock() {
  const item = find(selected);
  const card = el("section", undefined, "card");
  card.dataset.block = "work";
  const heading = el("h2");
  if (item) heading.append(dot(item.color), item.name);
  else heading.textContent = "Work";
  card.append(heading);
  if (item) card.append(classSummary(item));
  if (!model.classes.length) {
    card.append(el("p", "Add your first class to start. Then add homework, readings and tests, and they’ll show here, on Today and in Calendar."),
      button("Add a class", () => editClass(), "primary"));
    return card;
  }
  const filters = el("div", undefined, "school-filters");
  const byClass = select(filters, "filter-class", "Class", [["", "Every class"], ...model.classes.filter(entry => !entry.archived || entry.id === selected)
    .map(entry => [entry.id, entry.name])], selected);
  byClass.onchange = () => { choose(byClass.value); render(); };
  const byKind = select(filters, "filter-kind", "Type", [["", "Every type"], ...Object.entries(kinds)], kindFilter);
  byKind.onchange = () => { kindFilter = byKind.value; render(); };
  const finished = check(filters, "filter-done", "Show finished", showDone);
  finished.onchange = () => { showDone = finished.checked; render(); };
  card.append(filters);

  const entries = (item ? [item] : current()).flatMap(entry => entry.work.map(work => ({ item: entry, work })))
    .filter(({ work }) => !kindFilter || work.kind === kindFilter)
    .sort((a, b) => (a.work.due || "9999").localeCompare(b.work.due || "9999") || a.item.name.localeCompare(b.item.name));
  const { today } = model;
  const week = cmCalendar.shift(today, 6);
  const open = entries.filter(({ work }) => !work.done);
  const pick = test => open.filter(({ work }) => work.due && test(work.due));
  const later = pick(due => due > week);
  const folded = title => { const old = document.querySelector(`#blocks details[data-group="${title}"]`); return old ? !old.open : undefined; };
  const holds = (list, title, usual) => list.some(({ work }) => work.id === requested) ? false : folded(title) ?? usual;
  const groups = [
    ...group("Overdue", pick(due => due < today)),
    ...group("Today", pick(due => due === today)),
    ...group("Next 6 days", pick(due => due > today && due <= week)),
    ...group("Later", later, holds(later, "Later", later.length > 12)),
    ...group("No date", open.filter(({ work }) => !work.due)),
    ...(showDone ? group("Finished", entries.filter(({ work }) => work.done).reverse()) : [])
  ];
  card.append(...(groups.length ? groups : [el("p", entries.length ? "Everything here is finished." : "Nothing to do yet.")]));
  return card;
}

function todayBlock() {
  const card = el("section", undefined, "card");
  card.dataset.block = "today";
  const weekday = cmCalendar.date(model.today).getUTCDay();
  const list = el("ul", undefined, "school-meetings");
  for (const item of current().filter(entry => entry.days.includes(weekday)).sort((a, b) => (a.start || "99").localeCompare(b.start || "99"))) {
    const line = el("li");
    line.append(dot(item.color), el("strong", item.name), el("span", [times(item), item.room].filter(Boolean).join(" · ")));
    list.append(line);
  }
  if (!list.children.length) list.append(el("li", "No classes today."));
  card.append(el("h2", "Today’s classes"), list);
  return card;
}

function classRow(item) {
  const line = el("li");
  line.dataset.color = item.color;
  const week = cmCalendar.shift(model.today, 6);
  const open = item.work.filter(work => !work.done && work.due && !item.archived);
  const late = open.filter(work => work.due < model.today).length;
  const due = open.filter(work => work.due >= model.today && work.due <= week).length;
  const top = el("div", undefined, "school-class-top");
  const name = button(item.name, () => {
    choose(item.id);
    render();
    document.querySelector('[data-block="work"]').scrollIntoView({ block: "start" });
  }, "school-title");
  if (item.id === selected) name.setAttribute("aria-current", "true");
  top.append(name, el("strong", gradeText(item)));
  const text = [meets(item), late && late + " overdue", due && due + " due this week"].filter(Boolean).join(" · ");
  line.append(top);
  if (text) line.append(el("p", text));
  return line;
}

function classesBlock() {
  const card = el("section", undefined, "card");
  card.dataset.block = "classes";
  const list = el("ul", undefined, "school-classes");
  list.append(...current().map(classRow));
  if (!list.children.length) list.append(el("li", "No classes yet."));
  card.append(el("h2", "Classes"), list);
  const past = model.classes.filter(item => item.archived);
  if (past.length) {
    const details = el("details");
    details.dataset.group = "Past classes";
    details.open = document.querySelector('#blocks details[data-group="Past classes"]')?.open || false;
    const older = el("ul", undefined, "school-classes");
    older.append(...past.map(classRow));
    details.append(el("summary", "Past classes (" + past.length + ")"), older);
    card.append(details);
  }
  return card;
}

function render() {
  if (selected && !find(selected)) choose("");
  const target = requested && model.classes.flatMap(item => item.work).find(work => work.id === requested);
  if (target?.done) showDone = true;
  const focused = document.activeElement?.closest?.("#blocks [name]")?.name;
  byId("blocks").replaceChildren(workBlock(), todayBlock(), classesBlock());
  if (focused) document.querySelector(`#blocks [name="${focused}"]`)?.focus();
  cmLayout.arrange();
  const line = target && byId("work-" + target.id);
  requested = null;
  if (line) {
    line.classList.add("highlight");
    line.scrollIntoView({ block: "center" });
  }
}

async function refresh() {
  model = await cmSession.request("school-list");
  render();
}

form.onsubmit = async event => {
  event.preventDefault();
  if (saving) return;
  const save = byId("save");
  save.disabled = saving = true;
  const feedback = byId("editor-status");
  const before = feedback.textContent;
  try {
    const action = submit(Object.fromEntries(new FormData(form)));
    if (feedback.textContent === before) feedback.textContent = "Saving…";
    if (await action !== false) editor.close();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    save.disabled = saving = false;
  }
};
byId("delete").onclick = async event => {
  const control = event.currentTarget;
  if (saving) return;
  if (!control.hasAttribute("data-sure")) {
    control.setAttribute("data-sure", "");
    control.textContent = remove.sure;
    return;
  }
  control.disabled = saving = true;
  try {
    await remove.run();
    editor.close();
  } catch (error) {
    byId("editor-status").textContent = error.message;
  } finally {
    control.disabled = saving = false;
  }
};
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").onclick = () => { if (!saving) editor.close(); };
byId("actions").append(button("Add work", () => editWork(), "primary"), button("Add class", () => editClass()),
  button("Reading schedule", planReadings),
  button("Move from Checklist", () => moveTasks().catch(error => { status.textContent = error.message; })));

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
// Work can also be finished from Today, so catch up when someone comes back to this tab.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && model && !editor.open && !saving) refresh().catch(() => {});
});
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("School is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  // The calculator works even when the classes can't be loaded.
  cmCalculator.start();
  model = await cmSession.request("school-list");
  cmLayout.follow("done", value => { showDone = value === "shown"; render(); }, { opening: true });
  cmLayout.follow("grades", render);
  render();
  byId("school-workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
