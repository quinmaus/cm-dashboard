"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const panelStatus = byId("panel-status");
const editor = byId("editor");
const form = byId("editor-form");
const fields = form.elements;
const search = byId("search");
const names = { note: "Note", reminder: "Reminder", routine: "Routine" };
const tabs = ["note", "reminder", "routine", "checklist"];
const query = new URLSearchParams(location.search);
// Older links from the dashboard and Calendar use ?planning=<id>.
let requested = query.get("item") || query.get("planning");
let related = query.has("forTask") ? { kind: "task", id: query.get("forTask") }
  : query.has("forEvent") ? { kind: "event", id: query.get("forEvent") } : null;
let tab = tabs.includes(query.get("tab")) ? query.get("tab") : "note";
let model = { items: [], lists: [], today: "" };
let editing, targets = [], working = false, templateDraft = crypto.randomUUID();
search.value = query.get("q") || "";

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, handler, className) {
  const control = el("button", text);
  control.type = "button";
  if (className) control.className = className;
  control.onclick = handler;
  return control;
}

function link(href, text) {
  const anchor = el("a", text);
  anchor.href = href;
  return anchor;
}

function shift(day, count) {
  const value = new Date(day + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function friendly(day) {
  return new Date(day + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

const words = () => search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
const searchable = item => [item.title, item.body, item.tag, item.day, item.tasks?.map(task => task.title).join(" ")]
  .filter(Boolean).join(" ").toLowerCase();
const matches = item => words().every(word => searchable(item).includes(word));

// Wraps search words in <mark> without ever parsing the text as HTML.
function highlight(text) {
  const fragment = document.createDocumentFragment();
  const terms = words().map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length || !text) {
    fragment.append(text || "");
    return fragment;
  }
  const pattern = new RegExp("(" + terms.join("|") + ")", "gi");
  text.split(pattern).forEach((part, index) => fragment.append(index % 2 ? el("mark", part) : part));
  return fragment;
}

function source(target) {
  return "https://" + (target.kind === "task" ? "checklist" : "cal") + ".charlesmaus.com/?" +
    new URLSearchParams({ [target.kind]: target.id });
}

function remember() {
  const params = new URLSearchParams();
  if (tab !== cmLayout.setting("tab")) params.set("tab", tab);
  if (search.value.trim()) params.set("q", search.value.trim());
  if (related) params.set(related.kind === "task" ? "forTask" : "forEvent", related.id);
  history.replaceState(null, "", location.pathname + (params.size ? "?" + params : ""));
}

async function work(control, then, feedback = panelStatus) {
  if (working) return;
  working = true;
  control.disabled = true;
  feedback.textContent = "Saving…";
  try {
    await then();
    feedback.textContent = "";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    working = false;
    control.disabled = false;
  }
}

function change(item, action, values = {}) {
  const label = {
    complete: "Complete", skip: "Skip occurrence", snooze: "Snooze until tomorrow",
    archive: values.archived ? "Archive" : "Restore",
    pause: values.paused ? "Pause" : "Resume"
  }[action];
  return button(label, event => work(event.currentTarget, async () => {
    await cmSession.request("planning-" + action, { id: item.id, day: item.day, ...values });
    await refresh();
  }));
}

// ---- Editor ----

const targetKey = target => target ? JSON.stringify([target.kind, target.id]) : "";
function showTargets(selected) {
  const text = fields.linkSearch.value.trim().toLowerCase();
  fields.linkTarget.replaceChildren(new Option("No linked item", ""));
  for (const target of targets) {
    const key = targetKey(target);
    const label = (target.kind === "task" ? "Checklist" : "Calendar") + " · " + target.title +
      (target.date ? " · " + target.date.slice(0, 10) : "");
    if (key === selected || label.toLowerCase().includes(text)) fields.linkTarget.add(new Option(label, key));
  }
  if (selected && !Array.from(fields.linkTarget.options).some(option => option.value === selected)) {
    fields.linkTarget.add(new Option("Keep current link", selected));
  }
  fields.linkTarget.value = selected;
}
fields.linkSearch.oninput = () => showTargets(fields.linkTarget.value);

function showEditor(kind, item) {
  if (working) return;
  editing = item || { id: crypto.randomUUID(), kind };
  form.reset();
  byId("editor-heading").textContent = (item ? "Edit " : "New ") + names[kind].toLowerCase();
  byId("note-fields").hidden = kind !== "note";
  byId("day-field").hidden = kind === "note";
  byId("routine-fields").hidden = kind !== "routine";
  fields.day.required = kind !== "note";
  fields.day.value = item?.day || model.today;
  fields.title.value = item?.title || "";
  fields.body.value = item?.body || "";
  fields.tag.value = item?.tag || "";
  fields.pinned.checked = Boolean(item?.pinned);
  fields.mode.value = item?.mode || "fixed";
  fields.every.value = item?.every || cmLayout.setting("every");
  fields.lead.value = item?.lead || 0;
  const remove = byId("delete");
  remove.hidden = !item;
  remove.textContent = "Delete";
  delete remove.dataset.confirm;
  byId("tag-options").replaceChildren(...tagsOf(model.items).map(tag => new Option(tag)));
  targets = [];
  showTargets(targetKey(item ? item.link : related));
  const draft = editing;
  const feedback = byId("link-status");
  feedback.textContent = "Loading tasks and events…";
  cmSession.request("planning-targets").then(result => {
    if (editing !== draft || !editor.open) return;
    targets = result.targets.sort((a, b) => a.title.localeCompare(b.title));
    showTargets(fields.linkTarget.value);
    feedback.textContent = targets.length ? "" : "No personal tasks or events available.";
  }).catch(error => {
    if (editing === draft) feedback.textContent = error.message;
  });
  byId("editor-status").textContent = "";
  editor.showModal();
  fields.title.focus();
}

form.onsubmit = event => {
  event.preventDefault();
  work(event.submitter, async () => {
    const { id, revision, kind } = editing;
    const value = { id, revision, kind, title: fields.title.value, day: fields.day.value };
    const [targetKind, targetId] = JSON.parse(fields.linkTarget.value || "[]");
    value.link = targetKind ? { kind: targetKind, id: targetId } : null;
    if (kind === "note") Object.assign(value, { body: fields.body.value, tag: fields.tag.value.trim(), pinned: fields.pinned.checked });
    if (kind === "routine") Object.assign(value, { mode: fields.mode.value, every: Number(fields.every.value), lead: Number(fields.lead.value) });
    await cmSession.request("planning-save", value);
    requested = id;
    editor.close();
    await refresh();
  }, byId("editor-status"));
};
byId("delete").onclick = event => {
  const control = event.currentTarget;
  if (!control.dataset.confirm) {
    control.dataset.confirm = "1";
    control.textContent = "Click again to delete";
    return;
  }
  work(control, async () => {
    await cmSession.request("planning-delete", { id: editing.id });
    editor.close();
    await refresh();
  }, byId("editor-status"));
};
byId("cancel").onclick = () => { if (!working) editor.close(); };
editor.addEventListener("cancel", event => { if (working) event.preventDefault(); });

// ---- Lists ----

function tagsOf(items) {
  return [...new Set(items.filter(item => item.kind === "note" && item.tag).map(item => item.tag))]
    .sort((a, b) => a.localeCompare(b));
}

function visible(kind) {
  let items = model.items.filter(item => item.kind === kind);
  if (related) items = items.filter(item => item.link?.kind === related.kind && item.link.id === related.id);
  if (kind === "note") {
    const tag = byId("tag-filter").value;
    if (!byId("show-archived").checked) items = items.filter(item => !item.archived);
    if (tag) items = items.filter(item => item.tag === tag);
    items.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.title.localeCompare(b.title));
  } else {
    if (kind === "reminder" && !byId("show-completed").checked) items = items.filter(item => !item.done);
    if (kind === "routine" && !byId("show-paused").checked) items = items.filter(item => !item.paused);
    items.sort((a, b) => Number(Boolean(a.done)) - Number(Boolean(b.done)) || a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
  }
  return items.filter(matches);
}

function visibleLists() {
  return related ? [] : model.lists.filter(matches);
}

function linkedAnchor(item) {
  if (!item.link) return null;
  const anchor = link(source(item.link), item.link.kind === "task" ? "Open linked task" : "Open linked event");
  anchor.target = "_blank";
  anchor.rel = "noopener";
  return anchor;
}

function noteRow(item) {
  const row = el("li");
  const head = el("div");
  head.className = "notes-row-head";
  const title = el("strong");
  title.append(highlight(item.title));
  head.append(title);
  if (item.pinned) head.append(el("span", "Pinned"));
  if (item.tag) {
    const tag = button("", () => { byId("tag-filter").value = item.tag; render(); }, "notes-tag");
    tag.append(highlight(item.tag));
    tag.title = "Show only " + item.tag;
    head.append(tag);
  }
  if (item.archived) head.append(el("span", "Archived"));
  row.append(head);
  if (item.body) {
    const body = el("p");
    body.className = "notes-body";
    body.append(highlight(item.body));
    row.append(body);
  }
  const actions = el("div");
  actions.className = "notes-actions";
  actions.append(button("Edit", () => showEditor("note", item)));
  const anchor = linkedAnchor(item);
  if (anchor) actions.append(anchor);
  if (!item.link && !item.archived) {
    actions.append(button("Turn into task", event => {
      const taskId = crypto.randomUUID();
      const title = item.body?.split("\n").find(line => line.trim())?.trim().slice(0, 160) || item.title;
      work(event.currentTarget, async () => {
        await cmSession.request("planning-note-task", { id: item.id, taskId, title });
        await refresh();
        panelStatus.textContent = "Added “" + title + "” to your checklist.";
      });
    }));
  }
  actions.append(change(item, "archive", { archived: !item.archived }));
  row.append(actions);
  return row;
}

function datedRow(item) {
  const row = el("li");
  const head = el("div");
  head.className = "notes-row-head";
  const title = el("strong");
  title.append(highlight(item.title));
  head.append(title);
  if (item.paused) head.append(el("span", "Paused"));
  if (item.done) head.append(el("span", "Complete"));
  row.append(head);
  const when = item.kind === "routine"
    ? "Next " + friendly(item.day) + " · every " + item.every + (item.every === 1 ? " day" : " days") +
      (item.mode === "completion" ? " after completion" : "")
    : (item.done ? "Was due " : "Due ") + friendly(item.day);
  const overdue = !item.done && !item.paused && item.day < model.today;
  const detail = el("p", when + (overdue ? " · Overdue" : ""));
  if (overdue) row.classList.add("overdue");
  row.append(detail);
  const actions = el("div");
  actions.className = "notes-actions";
  actions.append(button("Edit", () => showEditor(item.kind, item)));
  if (!item.done && !item.paused && item.day <= model.today) actions.append(change(item, "complete"));
  if (item.kind === "routine") {
    actions.append(change(item, "pause", { paused: !item.paused }));
    if (!item.paused) actions.append(change(item, "skip"));
  }
  const anchor = linkedAnchor(item);
  if (anchor) actions.append(anchor);
  row.append(actions);
  if (item.kind === "routine" && item.history?.length) {
    const history = el("details");
    const occurrences = el("ul");
    for (const occurrence of item.history) {
      occurrences.append(el("li", occurrence.day + (occurrence.skipped ? " · Skipped " : " · Completed ") + occurrence.recorded));
    }
    history.append(el("summary", "History"), occurrences);
    row.append(history);
  }
  return row;
}

function listRow(list) {
  const row = el("li");
  const completed = list.tasks.filter(task => task.done).length;
  const head = el("div");
  head.className = "notes-row-head";
  const title = el("strong");
  title.append(highlight(list.title));
  head.append(title, el("span", completed + " of " + list.tasks.length + " done"));
  row.append(head);
  const tasks = el("ul");
  tasks.className = "notes-checks";
  for (const task of list.tasks) {
    const item = el("li");
    const label = el("label");
    label.className = "notes-check";
    const check = el("input");
    check.type = "checkbox";
    check.checked = task.done;
    check.onchange = () => {
      const done = check.checked;
      check.checked = task.done;
      work(check, async () => {
        const result = await cmSession.request("planning-template-status", { id: list.id, taskId: task.id, done });
        model.lists = result.lists;
        render();
      });
    };
    label.append(check, highlight(task.title));
    item.append(label);
    tasks.append(item);
  }
  row.append(tasks);
  return row;
}

function renderDue() {
  const due = byId("due");
  due.replaceChildren();
  const today = model.today;
  for (const item of model.items.filter(item => item.day && !item.paused && !item.done &&
    (item.snoozed || "") <= today && shift(item.day, -(item.lead || 0)) <= today)
    .sort((a, b) => a.day.localeCompare(b.day))) {
    const row = el("li");
    const open = button(item.title, () => reveal(item), "notes-link");
    row.append(open, el("span", " · " + names[item.kind] + " · " +
      (item.day > today ? "Due " + friendly(item.day) : item.day < today ? "Overdue" : "Today")));
    if (item.day < today) row.classList.add("overdue");
    if (item.day <= today) row.append(change(item, "complete"));
    row.append(change(item, "snooze"));
    due.append(row);
  }
  if (!due.children.length) due.append(el("li", "Nothing needs attention right now."));
}

function render() {
  const tagFilter = byId("tag-filter");
  const tag = tagFilter.value;
  tagFilter.replaceChildren(new Option("All tags", ""), ...tagsOf(model.items).map(name => new Option(name)));
  tagFilter.value = tagsOf(model.items).includes(tag) ? tag : "";
  const counts = { note: visible("note").length, reminder: visible("reminder").length,
    routine: visible("routine").length, checklist: visibleLists().length };
  for (const name of tabs) {
    const control = byId("tab-" + name);
    control.setAttribute("aria-selected", String(name === tab));
    control.tabIndex = name === tab ? 0 : -1;
    control.textContent = ({ note: "Notes", reminder: "Reminders", routine: "Routines", checklist: "Checklists" })[name] +
      " (" + counts[name] + ")";
    byId("filters-" + name)?.toggleAttribute("hidden", name !== tab);
  }
  byId("panel").setAttribute("aria-labelledby", "tab-" + tab);
  byId("template-form").hidden = tab !== "checklist" || Boolean(related);
  const list = byId("items");
  list.replaceChildren();
  const rows = tab === "checklist" ? visibleLists().map(listRow)
    : visible(tab).map(item => {
      const row = tab === "note" ? noteRow(item) : datedRow(item);
      row.dataset.id = item.id;
      return row;
    });
  list.append(...rows);
  if (!rows.length) {
    const plural = { note: "notes", reminder: "reminders", routine: "routines", checklist: "checklists" }[tab];
    list.append(el("li", words().length ? "No " + plural + " match “" + search.value.trim() + "”." +
      (Object.values(counts).some(Boolean) ? " Other tabs have matches." : "")
      : related ? "No " + plural + " are linked to this item." : "No " + plural + " yet."));
  }
  const filter = byId("link-filter");
  filter.hidden = !related;
  if (related) {
    filter.replaceChildren("Showing items linked to one " + (related.kind === "task" ? "checklist task" : "calendar event") + ". ",
      button("Show everything", () => { related = null; remember(); render(); }, "notes-link"));
  }
  renderDue();
  if (requested) {
    const row = list.querySelector('[data-id="' + CSS.escape(requested) + '"]');
    requested = null;
    if (row) {
      row.classList.add("highlight");
      row.tabIndex = -1;
      row.scrollIntoView({ block: "center" });
      row.focus({ preventScroll: true });
    }
  }
}

// Switches to the item's tab, clears filters that hide it, and scrolls to it.
function reveal(item) {
  tab = item.kind;
  if (!matches(item)) search.value = "";
  if (item.kind === "note") {
    if (item.archived) byId("show-archived").checked = true;
    if (byId("tag-filter").value && byId("tag-filter").value !== item.tag) byId("tag-filter").value = "";
  }
  if (item.done) byId("show-completed").checked = true;
  if (item.paused) byId("show-paused").checked = true;
  requested = item.id;
  remember();
  render();
}

async function refresh() {
  const [planning, templates] = await Promise.all([
    cmSession.request("planning-list"), cmSession.request("planning-template-list", {})
  ]);
  model = { items: planning.items, today: planning.today, lists: templates.lists || [] };
  if (requested) {
    const item = model.items.find(entry => entry.id === requested);
    if (item) {
      const id = requested;
      reveal(item);
      requested = id;
    }
  }
  render();
}

// ---- Controls ----

const tabList = document.querySelector(".notes-tabs");
for (const control of tabList.querySelectorAll("[role=tab]")) {
  control.onclick = () => { tab = control.dataset.tab; remember(); render(); };
}
tabList.onkeydown = event => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  tab = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
  remember();
  render();
  byId("tab-" + tab).focus();
};
let typing;
// While searching, move to the first tab with a match when the current one has none.
function followMatches() {
  if (!words().length) return;
  const counts = { note: visible("note").length, reminder: visible("reminder").length, routine: visible("routine").length, checklist: visibleLists().length };
  if (!counts[tab]) tab = tabs.find(name => counts[name]) || tab;
}
search.oninput = () => {
  clearTimeout(typing);
  typing = setTimeout(() => { followMatches(); remember(); render(); }, 120);
};
search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
document.addEventListener("keydown", event => {
  if (event.key === "/" && !editor.open && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
    event.preventDefault();
    search.focus();
  }
});
for (const id of ["tag-filter", "show-archived", "show-completed", "show-paused"]) byId(id).onchange = render;

// A link to an item, a search or a tab opens there instead.
if (!["item", "planning", "tab", "q", "forTask", "forEvent"].some(name => query.has(name))) {
  cmLayout.follow("tab", value => {
    tab = value;
    if (model.today) render();
  }, { opening: true });
}

const actions = byId("actions");
for (const [kind, title] of Object.entries(names)) {
  actions.append(button("New " + title.toLowerCase(), () => { tab = kind; remember(); render(); showEditor(kind); }));
}
actions.append(button("Refresh", event => work(event.currentTarget, refresh)));

byId("template-form").onsubmit = event => {
  event.preventDefault();
  const template = event.currentTarget;
  work(event.submitter, async () => {
    const result = await cmSession.request("planning-template", {
      id: templateDraft, title: template.elements.title.value, template: template.elements.template.value
    });
    templateDraft = crypto.randomUUID();
    template.reset();
    model.lists = result.lists;
    render();
  });
};

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Notes & Routines is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  status.textContent = "Loading…";
  await refresh();
  status.textContent = "";
  byId("workspace").hidden = false;
  remember();
  // The list may have rendered while hidden, so scroll to a requested item again.
  byId("items").querySelector(".highlight")?.scrollIntoView({ block: "center" });
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
