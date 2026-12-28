"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const editor = byId("editor");
const form = byId("editor-form");
const search = byId("search");
const pageSize = 20;
const query = new URLSearchParams(location.search);
let selected = query.get("meeting");
let wantedTodo = query.get("todo");
let list, meeting, earlier = [];
let whose = null, pastShown = pageSize, matches = null, searches = 0;
let editing, saving = false;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, label) {
  const control = el("button", text);
  control.type = "button";
  control.onclick = handler;
  if (label) {
    control.title = label;
    control.setAttribute("aria-label", label);
  }
  return control;
}

const address = id => "./" + (id ? "?" + new URLSearchParams({ meeting: id }) : "");
const longDay = day => cmCalendar.format(day, { weekday: "short", month: "short", day: "numeric",
  ...(day.slice(0, 4) !== cmCalendar.today().slice(0, 4) && { year: "numeric" }) });
const shortDay = day => cmCalendar.format(day, { month: "short", day: "numeric",
  ...(day.slice(0, 4) !== cmCalendar.today().slice(0, 4) && { year: "numeric" }) });
const plural = (count, one, many = one + "s") => count + " " + (count === 1 ? one : many);
// A time such as 14:05, some minutes later, as 2:05 PM.
function clock(time, later = 0) {
  const minutes = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + later) % 1440;
  const hours = Math.floor(minutes / 60);
  return (hours % 12 || 12) + ":" + String(minutes % 60).padStart(2, "0") + (hours < 12 ? " AM" : " PM");
}
const when = item => longDay(item.day) + (item.time ? ", " + clock(item.time) : "");
const isMe = (who, me) => ["me", me].includes(who?.toLowerCase());
const people = text => text.split(/[,;\n]/).map(name => name.trim()).filter(Boolean);
const planned = () => meeting.topics.reduce((sum, topic) => sum + (topic.minutes || 0), 0);

function plainClick(anchor, id) {
  anchor.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go(id);
  };
}

function meetingLink(id, text) {
  const anchor = el("a", text);
  anchor.href = address(id);
  plainClick(anchor, id);
  return anchor;
}

// ---- Saving. Changes show at once and are sent one after another, so typing never waits.

const outbox = [];
let sending = false, stopped = false, changes = 0, retryTimer, noteTimer, idle = [];

function saveNote(text, ...controls) {
  const note = byId("saving");
  clearTimeout(noteTimer);
  note.hidden = !text;
  note.classList.toggle("failed", controls.length > 0);
  note.replaceChildren(text, ...controls);
}

function queue(entry) {
  changes++;
  outbox.push(entry);
  // After a failure, everything waits for the retry.
  if (!stopped) send();
}

const waitForSaves = () => sending ? new Promise(resolve => idle.push(resolve)) : Promise.resolve();

// An entry's request is fixed the first time it's sent, so sending it again after a lost answer is safe.
async function send() {
  if (sending) return;
  sending = true;
  stopped = false;
  clearTimeout(retryTimer);
  saveNote("Saving…");
  let latest;
  while (outbox.length) {
    const entry = outbox[0];
    entry.request ||= entry.make();
    try {
      const result = entry.request && await cmSession.request(...entry.request);
      // Discarding while this was on its way emptied the list.
      if (outbox[0] !== entry) continue;
      outbox.shift();
      if (!result) continue;
      entry.done?.(result);
      latest = result;
    } catch (error) {
      if (outbox[0] !== entry) continue;
      stopped = true;
      // The browser couldn't reach the internet, so try again without being asked.
      if (error instanceof TypeError) retryTimer = setTimeout(send, 10000);
      saveNote((error instanceof TypeError ? "You’re offline. Your changes will be saved when you’re back. " : "Not saved. " + error.message + " "),
        button("Try again", send), button("Undo unsaved changes", discard));
      break;
    }
  }
  sending = false;
  if (!stopped) {
    saveNote(anyUnsaved() ? "" : "Saved");
    noteTimer = setTimeout(() => saveNote(""), 2500);
    if (latest?.id === selected && meeting) { meeting = latest; renderMeeting(); }
  }
  for (const resolve of idle.splice(0)) resolve();
}

function discard() {
  if (!window.confirm("Undo the changes that aren’t saved yet?")) return;
  outbox.length = 0;
  stopped = false;
  clearTimeout(retryTimer);
  for (const field of allFields()) field.dirty = false;
  saveNote("");
  open();
}

// Each row of a meeting keeps its boxes in row.fields. A box remembers what it started from ("base"), so the
// backend can keep what two people typed into the same notes.
const rows = new Map();
const allFields = () => [...rows.values()].flatMap(row => Object.values(row.fields));
const anyUnsaved = () => outbox.length > 0 || allFields().some(field => field.dirty);

function setValue(control, value) {
  if (control.value === value) return;
  const focused = document.activeElement === control && control.selectionStart !== null;
  const before = control.value, start = control.selectionStart, end = control.selectionEnd;
  control.value = value;
  if (focused) {
    // Keep the cursor in place when someone else's words arrive above it.
    const move = at => before.slice(0, at) === value.slice(0, at) ? at : Math.max(0, value.length - (before.length - at));
    control.setSelectionRange(move(start), move(end));
  }
  grow(control);
}

function grow(control) {
  if (control.tagName !== "TEXTAREA" || !control.isConnected) return;
  control.style.height = "auto";
  control.style.height = control.scrollHeight + 2 + "px";
}

function bind(row, kind, name, control, read = () => control.value) {
  const field = row.fields[name] = { control, dirty: false, base: "", read, show(value) {
    field.base = value;
    setValue(control, name === "minutes" ? (value ? String(value) : "") : value);
  } };
  let timer;
  const save = () => {
    clearTimeout(timer);
    if (field.dirty) flush(kind, row.dataset.id);
  };
  control.addEventListener("input", () => {
    changes++;
    field.dirty = true;
    grow(control);
    if (name !== "notes") return;
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
  });
  control.addEventListener("change", () => {
    // A title can't be empty, so an emptied one goes back to what it was.
    if (name === "title" && !control.value.trim()) {
      field.dirty = false;
      setValue(control, field.base);
      return;
    }
    if (!control.validity.valid) return;
    save();
  });
}

// Sends what changed in one row. This also works after the page has moved on to another meeting.
function flush(kind, id) {
  if (outbox.some(entry => entry.row === id && !entry.request)) return;
  const row = rows.get(id), target = meeting.id;
  let sent;
  queue({ row: id, make() {
    sent = Object.entries(row.fields).filter(([name, field]) => field.dirty && field.control.validity.valid &&
      (name !== "title" || field.control.value.trim())).map(([name, field]) => ({ name, field, value: field.read() }));
    if (!sent.length) return null;
    return ["meetings-item-save", { id: target, kind, item: { id, ...Object.fromEntries(sent.map(({ name, value }) => [name, value])) },
      base: { notes: row.fields.notes?.base } }];
  }, done(result) {
    const saved = result[kind].find(item => item.id === id);
    const local = meeting?.id === target && meeting[kind].find(item => item.id === id);
    for (const { name, field, value } of sent) {
      if (local) local[name] = saved[name];
      if (field.read() === value) {
        field.dirty = false;
        field.show(saved[name]);
      } else field.base = value; // Typed more in the meantime, which is sent next.
    }
  } });
}

function flushAll() {
  for (const row of rows.values()) {
    if (Object.values(row.fields).some(field => field.dirty)) flush(row.dataset.kind, row.dataset.id);
  }
}

function changeItem(kind, item, changed, target = meeting.id) {
  const request = ["meetings-item-save", { id: target, kind, item: { id: item.id, ...changed } }];
  queue({ make: () => request });
  if (changed.done && kind === "actions") window.cmConfetti?.rain();
}

function addItem(kind, item) {
  const request = ["meetings-item-save", { id: meeting.id, kind, item: { ...item }, add: true }];
  meeting[kind].push(item);
  queue({ make: () => request });
  renderMeeting();
}

function removeItem(kind, item, question) {
  if (!window.confirm(question)) return;
  const request = ["meetings-item-delete", { id: meeting.id, kind, itemId: item.id }];
  meeting[kind] = meeting[kind].filter(other => other.id !== item.id);
  queue({ make: () => request });
  renderMeeting();
}

function moveTopic(id, by) {
  const at = meeting.topics.findIndex(topic => topic.id === id);
  const others = meeting.topics.filter(topic => topic.id !== id);
  others.splice(at + by, 0, meeting.topics[at]);
  meeting.topics = others;
  const request = ["meetings-item-move", { id: meeting.id, kind: "topics", itemId: id, before: others[at + by + 1]?.id }];
  queue({ make: () => request });
  renderMeeting();
  const [up, down] = rows.get(id).querySelectorAll(".topic-move button");
  (by < 0 ? [up, down] : [down, up]).find(control => !control.disabled)?.focus();
}

// ---- One meeting

function check(label, className) {
  const box = el("input", undefined, className);
  box.type = "checkbox";
  box.setAttribute("aria-label", label);
  return box;
}

function input(tag, label, attributes) {
  const control = el(tag);
  Object.assign(control, attributes);
  control.setAttribute("aria-label", label);
  return control;
}

const find = (kind, id) => meeting[kind].find(item => item.id === id);

const builders = {
  topics(row, id) {
    const done = check("Covered");
    done.onchange = () => {
      find("topics", id).done = done.checked;
      changeItem("topics", { id }, { done: done.checked });
      renderMeeting();
    };
    const title = input("input", "Topic", { maxLength: 160, autocomplete: "off" });
    const minutes = input("input", "Minutes", { type: "number", min: "0", max: "600", step: "1", inputMode: "numeric" });
    const time = el("span", "", "topic-time");
    const length = el("label", undefined, "topic-minutes");
    length.append(minutes, " min");
    const move = el("span", undefined, "topic-move");
    move.append(button("↑", () => moveTopic(id, -1), "Move topic up"), button("↓", () => moveTopic(id, 1), "Move topic down"),
      button("✕", () => removeItem("topics", { id }, "Delete this topic" + (row.fields.notes.control.value.trim() ? " and its notes" : "") + "?"), "Delete topic"));
    const notes = input("textarea", "Notes on this topic", { maxLength: 4000, rows: 2, placeholder: "Notes" });
    const top = el("div", undefined, "topic-top");
    top.append(done, title, time, length, move);
    row.append(top, notes);
    bind(row, "topics", "title", title);
    bind(row, "topics", "minutes", minutes, () => Number(minutes.value));
    bind(row, "topics", "notes", notes);
    row.update = topic => {
      done.checked = topic.done === true;
      row.classList.toggle("covered", done.checked);
      const at = meeting.topics.indexOf(topic);
      const before = meeting.topics.slice(0, at).reduce((sum, item) => sum + (item.minutes || 0), 0);
      time.textContent = meeting.time && planned() ? clock(meeting.time, before) : "";
      move.children[0].disabled = at === 0;
      move.children[1].disabled = at === meeting.topics.length - 1;
    };
  },
  decisions(row, id) {
    const title = input("textarea", "Decision", { maxLength: 500, rows: 1 });
    // Enter finishes a decision instead of adding a line.
    title.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      title.blur();
    };
    row.append(title, button("✕", () => removeItem("decisions", { id }, "Delete this decision?"), "Delete decision"));
    bind(row, "decisions", "title", title);
    row.update = () => {};
  },
  actions(row, id) {
    const done = check("Done");
    done.onchange = () => {
      find("actions", id).done = done.checked;
      changeItem("actions", { id }, { done: done.checked });
      renderMeeting();
    };
    const title = input("input", "To-do", { maxLength: 160, autocomplete: "off" });
    const who = input("input", "Who does it", { maxLength: 254, placeholder: "Who?", autocomplete: "off" });
    who.setAttribute("list", "who-suggestions");
    const due = input("input", "Due date", { type: "date" });
    const date = el("label", "Due ", "meetings-date");
    date.append(due);
    row.append(done, title, who, date, button("✕", () => removeItem("actions", { id }, "Delete this to-do?"), "Delete to-do"));
    bind(row, "actions", "title", title);
    bind(row, "actions", "who", who);
    bind(row, "actions", "due", due);
    row.update = action => {
      done.checked = action.done === true;
      row.classList.toggle("covered", done.checked);
      row.classList.toggle("late", !done.checked && Boolean(action.due) && action.due < meeting.today);
    };
  }
};

// Updates rows in place, so nobody loses the box they're typing in.
function renderRows(kind) {
  const container = byId(kind);
  const items = meeting[kind];
  for (const row of [...container.children]) {
    if (items.some(item => item.id === row.dataset.id)) continue;
    rows.delete(row.dataset.id);
    row.remove();
  }
  items.forEach((item, index) => {
    let row = rows.get(item.id);
    if (!row) {
      row = el("li");
      row.id = "item-" + item.id;
      Object.assign(row.dataset, { id: item.id, kind });
      row.fields = {};
      builders[kind](row, item.id);
      rows.set(item.id, row);
    }
    if (container.children[index] !== row) container.insertBefore(row, container.children[index] || null);
    for (const [name, field] of Object.entries(row.fields)) if (!field.dirty) field.show(item[name] || "");
    row.update(item);
  });
}

function renderEarlier() {
  byId("earlier").hidden = !earlier.length;
  byId("earlier-list").replaceChildren(...earlier.map(action => todoRow(action, () => { action.done = !action.done; renderEarlier(); })));
}

function renderMeeting() {
  byId("list-view").hidden = true;
  byId("meeting-view").hidden = false;
  document.title = meeting.title + " | Meeting notes";
  byId("meeting-title").textContent = meeting.title;
  const total = planned();
  byId("meeting-when").textContent = when(meeting) + (meeting.time && total ? " to " + clock(meeting.time, total) : "");
  byId("meeting-people").textContent = meeting.people ? "With " + people(meeting.people).join(", ") : "";
  byId("meeting-sharing").textContent = meeting.space ? "Shared with everyone in " + meeting.space.title : "Only you can see this meeting.";
  byId("agenda-total").textContent = total ? plural(total, "minute") + " planned" : "";
  const add = byId("calendar-add"), added = byId("calendar-open");
  add.hidden = !["none", "moved"].includes(meeting.calendar);
  add.textContent = meeting.calendar === "moved" ? "Update in Calendar" : "Add to Calendar";
  added.hidden = meeting.calendar !== "added";
  added.href = "https://cal.charlesmaus.com/?" + new URLSearchParams({ day: meeting.day, event: meeting.id });
  const names = [meeting.space ? "" : "Me", ...meeting.members, ...people(meeting.people), ...meeting.actions.map(action => action.who)];
  byId("who-suggestions").replaceChildren(...[...new Set(names.filter(Boolean))].map(name => new Option("", name)));
  for (const kind of Object.keys(builders)) renderRows(kind);
  renderEarlier();
}

function summary() {
  const parts = [{ text: meeting.title, heading: true }, { text: byId("meeting-when").textContent },
    ...(meeting.people ? [{ text: byId("meeting-people").textContent }] : [])];
  const section = (title, items) => { if (items.length) parts.push({ text: title, heading: true }, { items }); };
  section("Agenda", meeting.topics.map(topic => ({ text: topic.title, notes: topic.notes?.trim() })));
  section("Decisions", meeting.decisions.map(item => ({ text: item.title })));
  section("Who does what next", meeting.actions.map(action => ({ text: (action.done ? "Done: " : "") + (action.who ? action.who + ": " : "") + action.title +
    (action.due ? " (due " + shortDay(action.due) + ")" : "") })));
  const text = parts.map(part => part.items ? part.items.map(item => "- " + item.text + (item.notes ? "\n  " + item.notes.replaceAll("\n", "\n  ") : "")).join("\n")
    : (part.heading && part !== parts[0] ? "\n" : "") + part.text).join("\n");
  const html = el("div");
  for (const part of parts) {
    if (!part.items) { html.append(el(part.heading ? (part === parts[0] ? "h2" : "h3") : "p", part.text)); continue; }
    const items = el("ul");
    for (const item of part.items) {
      const row = el("li", item.text);
      for (const line of item.notes ? item.notes.split("\n") : []) row.append(el("br"), line);
      items.append(row);
    }
    html.append(items);
  }
  return { text, html: html.innerHTML };
}

async function copySummary() {
  const { text, html } = summary();
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
}

// The buttons use what's typed, even if it isn't saved yet.
function readRows() {
  for (const kind of Object.keys(builders)) {
    for (const item of meeting[kind]) {
      for (const [name, field] of Object.entries(rows.get(item.id).fields)) if (field.dirty) item[name] = field.read();
    }
  }
}

byId("copy-summary").onclick = async () => {
  readRows();
  try {
    await copySummary();
    status.textContent = "Summary copied. Paste it anywhere.";
  } catch { status.textContent = "Your browser didn’t allow copying."; }
};
byId("email-summary").onclick = async () => {
  readRows();
  const emails = [...meeting.members, ...people(meeting.people)].filter(name => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(name) && name.toLowerCase() !== meeting.me);
  const start = "mailto:" + [...new Set(emails)].map(encodeURIComponent).join(",") + "?subject=" + encodeURIComponent("Notes: " + meeting.title) + "&body=";
  const body = encodeURIComponent(summary().text.replaceAll("\n", "\r\n"));
  // Mail apps cut off long links.
  if ((start + body).length < 1900) {
    location.href = start + body;
    return;
  }
  try {
    await copySummary();
    status.textContent = "These notes are too long to fill in for you, so they’re copied. Paste them into the email.";
    location.href = start;
  } catch { status.textContent = "Your browser didn’t allow copying."; }
};
byId("calendar-add").onclick = async event => {
  const control = event.target, id = meeting.id;
  control.disabled = true;
  status.textContent = "Saving…";
  try {
    const result = await cmSession.request("meetings-calendar", { id, length: Math.max(5, Math.min(1440, planned() || 60)) });
    if (selected === id) {
      meeting.calendar = result.calendar;
      renderMeeting();
    }
    status.textContent = "It’s in your Calendar.";
  } catch (error) { status.textContent = error.message; }
  finally { control.disabled = false; }
};

function addForm(id, kind, extra) {
  const entry = byId(id);
  entry.onsubmit = event => {
    event.preventDefault();
    const { title } = entry.elements;
    if (!title.value.trim()) return;
    addItem(kind, { id: crypto.randomUUID(), title: title.value.trim(), ...extra(entry.elements) });
    entry.reset();
    title.focus();
  };
}
addForm("add-topic", "topics", () => ({ minutes: Number(cmLayout.setting("minutes")) }));
addForm("add-decision", "decisions", () => ({}));
addForm("add-action", "actions", ({ who, due }) => ({ who: who.value.trim(), due: due.value }));

// ---- Every meeting

function todoRow(action, changed) {
  const row = el("li");
  const box = check("Done: " + action.title);
  box.checked = action.done === true;
  box.onchange = () => {
    changeItem("actions", action, { done: box.checked }, action.meetingId);
    changed();
  };
  const words = el("div");
  const late = action.due && action.due < cmCalendar.today() && !action.done;
  const note = el("p", (action.mine ? "You" : action.who || "Nobody yet") + (action.due ? " · " : ""));
  if (action.due) note.append(el("span", (late ? "Overdue, was due " : "Due ") + shortDay(action.due), late ? "late" : ""));
  note.append(" · ", meetingLink(action.meetingId, action.meeting));
  words.append(el("strong", action.title), note);
  row.classList.toggle("covered", box.checked);
  row.append(box, words);
  return row;
}

function meetingRow(item) {
  const row = el("li");
  const words = el("div");
  const facts = [when(item), item.space?.title, item.people && people(item.people).join(", ")].filter(Boolean);
  const counts = [item.topics && plural(item.topics, "topic"), item.decisions && plural(item.decisions, "decision"),
    item.actions && (item.open ? plural(item.open, "to-do") + " open" : "All to-dos done")].filter(Boolean);
  const title = el("strong");
  title.append(meetingLink(item.id, item.title));
  words.append(title, el("p", facts.join(" · ")));
  if (counts.length) words.append(el("p", counts.join(" · ")));
  row.append(words);
  return row;
}

function block(name, title, items, empty, ...tools) {
  const section = el("section", undefined, "card");
  section.dataset.block = name;
  const top = el("div", undefined, "meetings-top");
  top.append(el("h2", title), ...tools);
  const rowsList = el("ul");
  rowsList.append(...items);
  section.append(top, items.length ? rowsList : el("p", empty));
  return section;
}

function renderList() {
  byId("meeting-view").hidden = true;
  byId("list-view").hidden = false;
  document.title = "Meeting notes | CM Apps";
  byId("search-field").hidden = !list.meetings.length;
  const found = list.meetings.filter(item => !matches || matches.includes(item.id));
  const byTime = (a, b) => (a.day + a.time).localeCompare(b.day + b.time) || a.title.localeCompare(b.title);
  const coming = found.filter(item => item.day >= list.today).sort(byTime);
  const past = found.filter(item => item.day < list.today).sort(byTime).reverse();
  const todos = list.open.filter(action => !matches || matches.includes(action.meetingId))
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title));
  whose ??= cmLayout.setting("open");
  const shown = whose === "mine" ? todos.filter(action => action.mine) : todos;
  const choice = el("div", undefined, "meetings-choice");
  for (const [value, text, count] of [["mine", "Yours", todos.filter(action => action.mine && !action.done).length], ["all", "Everyone’s", todos.filter(action => !action.done).length]]) {
    const control = button(text + " (" + count + ")", () => {
      whose = value;
      renderList();
      byId("blocks").querySelector('.meetings-choice [aria-pressed="true"]').focus();
    });
    control.setAttribute("aria-pressed", String(whose === value));
    choice.append(control);
  }
  const pastBlock = block("past", "Past meetings", past.slice(0, pastShown).map(meetingRow), matches ? "No past meetings match." : "No past meetings yet.");
  if (past.length > pastShown) pastBlock.append(button("Show more", () => { pastShown += pageSize; renderList(); }));
  byId("blocks").replaceChildren(
    block("coming", "Coming up", coming.map(meetingRow), matches ? "No coming meetings match." : "No meetings coming up. Press New meeting to write an agenda."),
    block("open", "Who does what next", shown.map(action => todoRow(action, () => { action.done = !action.done; renderList(); })),
      whose === "mine" ? "Nothing for you to do." : "Nothing left to do.", ...(todos.length ? [choice] : [])),
    pastBlock);
  window.cmLayout?.arrange();
}

let searchTimer;
search.oninput = () => {
  clearTimeout(searchTimer);
  const mine = ++searches;
  const words = search.value.trim();
  if (!words) {
    matches = null;
    status.textContent = "";
    renderList();
    return;
  }
  searchTimer = setTimeout(async () => {
    status.textContent = "Searching…";
    try {
      const { ids } = await cmSession.request("meetings-search", { query: words });
      if (mine !== searches) return;
      matches = ids;
      status.textContent = "";
      if (!selected) renderList();
    } catch (error) { if (mine === searches) status.textContent = error.message; }
  }, 400);
};

// ---- Adding a meeting and changing its details

function edit(kind) {
  if (saving || (kind !== "new" && !meeting) || !list) return;
  const next = kind === "next";
  const source = kind === "new" ? null : meeting;
  editing = { kind, id: kind === "edit" ? meeting.id : crypto.randomUUID(), previous: next ? meeting.id : undefined };
  byId("editor-heading").textContent = next ? "Plan next meeting" : source ? "Meeting details" : "New meeting";
  byId("editor-note").textContent = next ? "Topics you didn’t check off move to the new agenda. Open to-dos show there too." : "";
  byId("editor-status").textContent = "";
  const { title, day, time, people: names, space } = form.elements;
  title.value = source?.title || "";
  const today = cmCalendar.today();
  const week = source && cmCalendar.shift(source.day, 7);
  day.value = next ? (week >= today ? week : today) : source?.day || today;
  time.value = source?.time || "";
  names.value = source?.people || "";
  const spaces = source?.space && !list.spaces.some(item => item.id === source.space.id) ? [...list.spaces, source.space] : list.spaces;
  space.replaceChildren(new Option("Only me", ""), ...spaces.map(item => new Option("Everyone in " + item.title, item.id)));
  space.value = source?.space?.id || "";
  // Only the person who made a meeting can change who it's shared with.
  space.disabled = kind === "edit" && !meeting.mine;
  byId("space-field").hidden = !spaces.length;
  space.onchange = () => { byId("space-note").hidden = !space.value; };
  space.onchange();
  byId("delete-meeting").hidden = kind !== "edit" || !meeting.manage;
  editor.showModal();
  if (kind !== "edit") title.focus();
}

async function submit(run) {
  if (saving) return;
  saving = true;
  const controls = [...editor.querySelectorAll("button")];
  for (const control of controls) control.disabled = true;
  byId("editor-status").textContent = "Saving…";
  try {
    // What was just typed goes first, because a follow-up copies from it.
    flushAll();
    if (stopped) send();
    await waitForSaves();
    if (stopped) throw new Error("Your last changes aren’t saved yet. Try again in a moment.");
    const show = await run();
    editor.close();
    show();
  } catch (error) {
    byId("editor-status").textContent = error.message;
  } finally {
    saving = false;
    for (const control of controls) control.disabled = false;
  }
}

form.onsubmit = event => {
  event.preventDefault();
  const { title, day, time, people: names, space } = form.elements;
  const value = { id: editing.id, previous: editing.previous, title: title.value, day: day.value, time: time.value, people: names.value, space: space.value };
  submit(async () => {
    const result = await cmSession.request("meetings-save", value);
    return () => {
      if (editing.kind === "edit") {
        meeting = result;
        renderMeeting();
      } else go(result.id);
    };
  });
};
byId("delete-meeting").onclick = () => {
  if (!window.confirm("Delete " + meeting.title + " and its notes" + (meeting.space ? " for everyone in " + meeting.space.title : "") + "? You can’t undo this.")) return;
  submit(async () => {
    await cmSession.request("meetings-delete", { id: meeting.id });
    return () => go(null);
  });
};
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").onclick = () => editor.close();
byId("new-meeting").onclick = () => edit("new");
byId("edit-details").onclick = () => edit("edit");
byId("next-meeting").onclick = () => edit("next");
plainClick(byId("all-meetings"), null);

// ---- Opening pages

function go(id) {
  history.pushState(null, "", address(id));
  leave(id);
}

function leave(id) {
  if (meeting) flushAll();
  selected = id;
  open();
}

async function open() {
  meeting = null;
  earlier = [];
  rows.clear();
  for (const kind of Object.keys(builders)) byId(kind).replaceChildren();
  for (const id of ["add-topic", "add-decision", "add-action"]) byId(id).reset();
  byId("list-view").hidden = byId("meeting-view").hidden = true;
  status.textContent = "Loading…";
  const id = selected;
  try {
    await waitForSaves();
    // The list also has the open to-dos from earlier meetings.
    const [all, one] = await Promise.all([cmSession.request("meetings-list"), id && cmSession.request("meetings-get", { id })]);
    if (id !== selected) return;
    list = all;
    status.textContent = "";
    if (!id) {
      renderList();
      return;
    }
    meeting = one;
    earlier = list.open.filter(action => action.series === one.series && action.meetingId !== id)
      .filter(action => {
        const from = list.meetings.find(item => item.id === action.meetingId);
        return from && from.day + from.time <= one.day + one.time;
      });
    renderMeeting();
    window.scrollTo(0, 0);
    if (wantedTodo) {
      const row = byId("item-" + wantedTodo);
      wantedTodo = null;
      row?.classList.add("highlight");
      row?.scrollIntoView({ block: "center" });
    }
  } catch (error) {
    if (id !== selected) return;
    status.textContent = error.message + " ";
    if (id) status.append(meetingLink(null, "All meetings"));
  }
}

window.addEventListener("popstate", () => {
  if (editor.open) editor.close();
  leave(new URLSearchParams(location.search).get("meeting"));
});
window.addEventListener("resize", () => { for (const field of allFields()) grow(field.control); });
window.addEventListener("beforeunload", event => { if (anyUnsaved()) event.preventDefault(); });

// Shows what other people in the space write.
async function refresh() {
  if (document.hidden || editor.open || saving || sending || stopped || (selected ? !meeting : !list)) return;
  const id = selected, before = changes;
  try {
    const result = id ? await cmSession.request("meetings-get", { id }) : await cmSession.request("meetings-list");
    if (id !== selected || before !== changes || sending || editor.open) return;
    if (id) { meeting = result; renderMeeting(); }
    else { list = result; renderList(); }
  } catch (error) { if (id === selected) status.textContent = error.message; }
}

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  if (anyUnsaved() && !window.confirm("Some changes aren’t saved yet. Sign out anyway?")) return;
  outbox.length = 0;
  for (const field of allFields()) field.dirty = false;
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    const request = el("a", "Request access on the CM Apps homepage.");
    request.href = "https://login.charlesmaus.com/#invite-request-card";
    status.append("Meeting notes is invite-only. ", request);
    return;
  }
  byId("sign-out").hidden = false;
  await open();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && meeting) flushAll();
    else refresh();
  });
  window.setInterval(() => { if (meeting?.space) refresh(); }, 30000);
}).catch(error => {
  const home = el("a", "CM Apps homepage");
  home.href = "https://login.charlesmaus.com/#invite-request-card";
  status.replaceChildren(error.message, " ", home);
  byId("sign-in").hidden = false;
});
