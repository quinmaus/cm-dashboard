"use strict";

window.openPlanning = () => {
  const byId = id => document.getElementById(id);
  const form = byId("planning-form");
  const fields = form.elements;
  const editor = byId("planning-editor");
  const status = byId("planning-status");
  const params = new URLSearchParams(location.search);
  const names = { note: "Note", reminder: "Reminder", routine: "Routine" };
  let editing;
  let templateDraft = crypto.randomUUID();
  let working = false;
  let current;
  let requested = params.get("planning");
  const related = params.has("forTask") ? { kind: "task", id: params.get("forTask") }
    : params.has("forEvent") ? { kind: "event", id: params.get("forEvent") } : null;
  let targets = [];

  function node(tag, text) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function link(item) {
    const anchor = node("a", item.title);
    anchor.href = "/?" + new URLSearchParams({ planning: item.id }) + "#planning";
    return anchor;
  }

  function source(item) {
    const task = item.kind === "task";
    return "https://" + (task ? "checklist" : "cal") + ".charlesmaus.com/?" +
      new URLSearchParams({ [item.kind]: item.id });
  }

  const targetKey = target => target ? JSON.stringify([target.kind, target.id]) : "";
  function showTargets(selected) {
    const query = fields.linkSearch.value.trim().toLowerCase();
    fields.linkTarget.replaceChildren(new Option("No linked item", ""));
    for (const target of targets) {
      const key = targetKey(target);
      const label = (target.kind === "task" ? "Checklist" : "Calendar") + " · " + target.title +
        (target.date ? " · " + target.date.slice(0, 10) : "");
      if (key === selected || label.toLowerCase().includes(query)) fields.linkTarget.add(new Option(label, key));
    }
    if (selected && !Array.from(fields.linkTarget.options).some(option => option.value === selected)) {
      fields.linkTarget.add(new Option("Keep current link", selected));
    }
    fields.linkTarget.value = selected;
  }
  fields.linkSearch.oninput = () => showTargets(fields.linkTarget.value);

  async function work(button, then, feedback = status) {
    if (working) return;
    working = true;
    button.disabled = true;
    feedback.textContent = "Saving…";
    try {
      await then();
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      working = false;
      button.disabled = false;
    }
  }

  function button(title, handler) {
    const control = node("button", title);
    control.type = "button";
    control.onclick = handler;
    return control;
  }

  function change(item, action, values = {}) {
    const label = {
      complete: "Complete", skip: "Skip occurrence", snooze: "Snooze until tomorrow",
      archive: values.archived ? "Archive note" : "Restore note",
      pause: values.paused ? "Pause" : "Resume routine"
    }[action];
    return button(label, event => work(event.currentTarget, async () => {
      await cmSession.request("planning-" + action, { id: item.id, day: item.day, ...values });
      await refresh();
    }));
  }

  function showEditor(kind, item) {
    editing = item || { id: crypto.randomUUID(), kind };
    form.reset();
    byId("planning-editor-heading").textContent = (item ? "Edit " : "New ") + names[kind].toLowerCase();
    byId("planning-note-fields").hidden = kind !== "note";
    byId("planning-day-field").hidden = kind === "note";
    byId("planning-routine-fields").hidden = kind !== "routine";
    fields.day.required = kind !== "note";
    fields.day.value = item?.day || current?.today || cmCalendar.today();
    fields.title.value = item?.title || "";
    fields.body.value = item?.body || "";
    fields.tag.value = item?.tag || "";
    targets = [];
    showTargets(targetKey(item ? item.link : related));
    const draft = editing;
    const feedback = byId("planning-link-status");
    feedback.textContent = "Loading tasks and events…";
    cmSession.request("planning-targets").then(result => {
      if (editing !== draft || !editor.open) return;
      targets = result.targets.sort((a, b) => a.title.localeCompare(b.title));
      showTargets(fields.linkTarget.value);
      feedback.textContent = targets.length ? "" : "No personal tasks or events available.";
    }).catch(error => {
      if (editing === draft) feedback.textContent = error.message;
    });
    fields.pinned.checked = Boolean(item?.pinned);
    fields.mode.value = item?.mode || "fixed";
    fields.every.value = item?.every || 7;
    fields.lead.value = item?.lead || 0;
    byId("planning-editor-status").textContent = "";
    editor.showModal();
    fields.title.focus();
  }

  function renderItems({ items, today }) {
    const list = byId("planning-items");
    const due = byId("planning-due");
    list.replaceChildren();
    due.replaceChildren();
    const visible = related ? items.filter(item => item.link?.kind === related.kind && item.link.id === related.id) : items;
    for (const item of visible.slice().sort((a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.title.localeCompare(b.title))) {
      const row = node("li");
      row.className = "planning-item";
      const title = node("strong", item.title);
      row.append(title, node("small", names[item.kind] + (item.archived ? " · Archived" : "")));
      row.append(button("Edit", () => showEditor(item.kind, item)));
      if (item.link) {
        const anchor = node("a", item.link.kind === "task" ? "Open linked task" : "Open linked event");
        anchor.href = source(item.link);
        row.append(anchor);
      }
      if (item.kind === "note") {
        if (item.tag) row.append(node("small", item.tag));
        if (item.body) row.append(node("p", item.body));
        if (!item.link && !item.archived) {
          const create = node("form");
          const label = node("label", "Task title");
          const input = node("input");
          input.required = true;
          input.maxLength = 160;
          input.value = item.body?.split("\n").find(line => line.trim())?.slice(0, 160) || item.title;
          label.append(input);
          const taskId = crypto.randomUUID();
          create.className = "workspace-form";
          create.append(label, node("button", "Create personal task"));
          create.onsubmit = event => {
            event.preventDefault();
            work(event.submitter, async () => {
              await cmSession.request("planning-note-task", { id: item.id, taskId, title: input.value });
              window.reloadChecklist?.();
              window.refreshToday?.();
              await refresh();
            });
          };
          const taskDetails = node("details");
          taskDetails.append(node("summary", "Turn into task"), create);
          row.append(taskDetails);
        }
        row.append(change(item, "archive", { archived: !item.archived }));
      } else {
        const next = item.kind === "routine" ? "Next " : "Due ";
        row.append(node("small", item.done ? "Complete" : next + item.day + (item.paused ? " · Paused" : "")));
        if (item.kind === "routine") {
          row.append(change(item, "pause", { paused: !item.paused }));
          if (!item.paused) row.append(change(item, "skip"));
          if (item.history.length) {
            const history = node("details");
            const occurrences = node("ul");
            for (const occurrence of item.history) {
              occurrences.append(node("li", occurrence.day + (occurrence.skipped ? " · Skipped " : " · Completed ") + occurrence.recorded));
            }
            history.append(node("summary", "History"), occurrences);
            row.append(history);
          }
        }
      }
      list.append(row);
      if (requested === item.id) {
        row.tabIndex = -1;
        row.focus();
        row.scrollIntoView({ block: "center" });
        requested = null;
      }
    }
    if (!list.children.length) list.append(node("li", related ? "No notes, reminders, or routines linked to this item." : "No notes, reminders, or routines yet."));
    for (const item of items.filter(item => item.day && !item.paused && !item.done &&
      (item.snoozed || "") <= today && cmCalendar.shift(item.day, -(item.lead || 0)) <= today)
      .sort((a, b) => a.day.localeCompare(b.day))) {
      const row = node("li");
      row.append(link(item), " · " + (item.day > today ? "Due " + item.day : item.day < today ? "Overdue" : "Today"));
      if (item.day <= today) row.append(change(item, "complete"));
      row.append(change(item, "snooze"));
      due.append(row);
    }
    if (!due.children.length) due.append(node("li", "No reminders or routines need attention."));
    byId("planning-today").hidden = false;
  }

  function renderLists(lists) {
    const section = byId("template-lists");
    section.replaceChildren();
    for (const list of lists) {
      const details = node("details");
      const completed = list.tasks.filter(task => task.done).length;
      details.open = completed < list.tasks.length;
      details.append(node("summary", list.title + " · " + completed + "/" + list.tasks.length));
      const tasks = node("ul");
      for (const task of list.tasks) {
        const row = node("li");
        const label = node("label");
        const check = node("input");
        check.type = "checkbox";
        check.checked = task.done;
        check.onchange = () => {
          const done = check.checked;
          check.checked = task.done;
          work(check, async () => {
            const { lists } = await cmSession.request("planning-template-status", { id: list.id, taskId: task.id, done });
            renderLists(lists);
          });
        };
        label.append(check, task.title);
        row.append(label);
        tasks.append(row);
      }
      details.append(tasks);
      section.append(details);
    }
  }

  async function refresh() {
    const [planning, checklist] = await Promise.all([
      cmSession.request("planning-list"), cmSession.request("list")
    ]);
    current = planning;
    renderItems(planning);
    renderLists(checklist.lists || []);
  }

  form.onsubmit = event => {
    event.preventDefault();
    work(event.submitter, async () => {
      const { id, revision, kind } = editing;
      const value = { id, revision, kind, title: fields.title.value, day: fields.day.value };
      const [targetKind, targetId] = JSON.parse(fields.linkTarget.value || "[]");
      value.link = targetKind ? { kind: targetKind, id: targetId } : null;
      if (kind === "note") Object.assign(value, { body: fields.body.value, tag: fields.tag.value,
        pinned: fields.pinned.checked });
      if (kind === "routine") Object.assign(value, { mode: fields.mode.value, every: Number(fields.every.value), lead: Number(fields.lead.value) });
      await cmSession.request("planning-save", value);
      editor.close();
      await refresh();
    }, byId("planning-editor-status"));
  };
  byId("planning-close").onclick = () => { if (!working) editor.close(); };
  editor.addEventListener("cancel", event => { if (working) event.preventDefault(); });
  byId("template-form").onsubmit = event => {
    event.preventDefault();
    const template = event.currentTarget;
    work(event.submitter, async () => {
      const { lists } = await cmSession.request("planning-template", {
        id: templateDraft, title: template.elements.title.value, template: template.elements.template.value
      });
      templateDraft = crypto.randomUUID();
      template.reset();
      renderLists(lists);
    });
  };
  const launch = byId("planning-buttons");
  for (const [kind, title] of Object.entries(names)) launch.append(button("New " + title.toLowerCase(), () => showEditor(kind)));
  launch.append(button("Refresh", event => work(event.currentTarget, refresh)));
  window.refreshPlanning = () => refresh().catch(error => { status.textContent = error.message; });
  byId("planning").hidden = byId("planning-nav").hidden = false;
  if (location.hash === "#planning") byId("planning").scrollIntoView();
  window.refreshPlanning();
};
