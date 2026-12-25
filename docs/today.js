"use strict";

window.openToday = () => {
  const byId = id => document.getElementById(id);
  const { today, shift, format, summary, overlaps } = cmCalendar;
  const dialog = byId("capture");
  const form = byId("capture-form");
  const fields = form.elements;
  const status = byId("today-status");
  const retry = byId("today-reload");
  const dayPicker = byId("today-day");
  const selectedDay = () => shift(today(), Number(dayPicker.value));
  const calendar = "https://cal.charlesmaus.com/";
  const checklist = "https://checklist.charlesmaus.com/";
  let draftId = crypto.randomUUID();
  let saving = false;
  let generation = 0;
  let opened = false;

  function link(url, params, title) {
    const anchor = document.createElement("a");
    anchor.href = url + "?" + new URLSearchParams(params);
    anchor.textContent = title;
    return anchor;
  }

  function append(list, ...content) {
    const row = document.createElement("li");
    row.append(...content);
    list.append(row);
    return row;
  }

  function taskLink(task) {
    return link(checklist, { task: task.id }, task.title);
  }

  function eventLink(event, day) {
    return link(calendar, { day, event: event.id }, event.title);
  }

  async function refresh() {
    // Quick Add works without Today, which loads the first time it opens.
    if (!opened) return;
    const request = ++generation;
    const day = selectedDay();
    const isToday = day === today();
    byId("today-date").textContent = format(day, { dateStyle: "full" });
    status.textContent = "Loading your day…";
    retry.hidden = true;
    try {
      const [calendarData, checklistData] = await Promise.all([
        window.cmAppAccess?.cal === false ? { events: [] } : cmSession.request("calendar-list", { from: day, to: shift(day, 4) }),
        window.cmAppAccess?.checklist === false ? { tasks: [] } : cmSession.request("list")
      ]);
      if (request !== generation) return;
      const events = byId("today-events");
      const tasks = byId("today-tasks");
      const soon = byId("today-soon");
      for (const list of [events, tasks, soon]) list.replaceChildren();
      const now = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Denver", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).format(new Date());
      const todayEvents = calendarData.events.filter(event => overlaps(event, day));
      const next = isToday && todayEvents.find(event => !event.allDay && event.end > day + "T" + now);
      const ended = event => isToday && !event.allDay && event.end <= day + "T" + now;
      // Ended events go last so they don't push the next one off the card's first page.
      for (const event of [...todayEvents.filter(event => !ended(event)), ...todayEvents.filter(ended)]) {
        append(events, event === next ? "Next · " : "", eventLink(event, day), cmHomeItem.note(summary(event) +
          (event.location ? " · " + event.location : "") + (ended(event) ? " · Ended" : "")));
      }
      for (const task of checklistData.tasks.filter(task => !task.done && (!task.due || task.due <= day))
        .sort((first, second) => (first.due || "9999").localeCompare(second.due || "9999"))) {
        const complete = document.createElement("button");
        complete.type = "button";
        complete.textContent = "Complete";
        const tomorrow = document.createElement("button");
        tomorrow.type = "button";
        cmHomeItem.done(complete);
        cmHomeItem.later(tomorrow, "Move to ", isToday ? "tomorrow" : "next day");
        const row = append(tasks, taskLink(task), task.due && task.due < today() ? cmHomeItem.note("Overdue") : "", complete, tomorrow);
        for (const [button, action, value] of [
          [complete, "complete", task.id], [tomorrow, "due", { id: task.id, due: shift(day, 1) }]
        ]) {
          button.onclick = async () => {
            complete.disabled = tomorrow.disabled = true;
            try {
              await cmSession.request(action, value);
              window.reloadChecklist?.();
              await refresh();
              if (!row.isConnected) byId("quick-add").focus();
            } catch (error) {
              status.textContent = error.message;
              complete.disabled = tomorrow.disabled = false;
            }
          };
        }
      }
      const later = calendarData.events.filter(event => event.start.slice(0, 10) > day)
        .map(event => ({ day: event.start.slice(0, 10), item: eventLink(event, event.start.slice(0, 10)) }));
      for (const task of checklistData.tasks.filter(task => !task.done && task.due > day && task.due <= shift(day, 4))) {
        later.push({ day: task.due, item: taskLink(task) });
      }
      for (const entry of later.sort((first, second) => first.day.localeCompare(second.day))) {
        append(soon, format(entry.day, { month: "short", day: "numeric" }) + " · ", entry.item);
      }
      if (!events.children.length) append(events, isToday ? "No events today." : "No events tomorrow.");
      if (!tasks.children.length) append(tasks, isToday ? "No tasks need attention today." : "No tasks need attention tomorrow.");
      if (!soon.children.length) append(soon, "Nothing scheduled in the next four days.");
      status.textContent = "";
    } catch (error) {
      if (request !== generation) return;
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  function setKind() {
    const event = fields.kind.value === "event";
    const note = fields.kind.value === "note";
    const reminder = fields.kind.value === "reminder";
    fields.title.maxLength = event ? 120 : 160;
    fields.day.required = event || reminder;
    byId("capture-date-field").hidden = note;
    byId("capture-note").hidden = !note;
    byId("capture-date-label").textContent = event ? "Event date" : reminder ? "Reminder date" : "Due date (optional)";
    byId("capture-times").hidden = !event;
    for (const time of [fields.start, fields.end]) {
      time.disabled = !event;
      time.required = event;
    }
  }

  byId("quick-add").onclick = () => {
    fields.day.value = selectedDay();
    setKind();
    dialog.showModal();
    fields.title.focus();
  };
  // The menu's Quick Add opens the form here instead of reloading the page.
  for (const shortcut of document.querySelectorAll(".site-quick-add, .site-links .site-action")) {
    shortcut.addEventListener("click", event => {
      event.preventDefault();
      byId("quick-add").click();
    });
  }
  byId("capture-close").onclick = () => dialog.close();
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  fields.kind.onchange = setKind;
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    const { kind, title, day, start, end, body } = Object.fromEntries(new FormData(form));
    const creatingEvent = kind === "event";
    const planning = kind === "note" || kind === "reminder";
    const controls = Array.from(fields).filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    saving = true;
    byId("capture-status").textContent = "Saving…";
    try {
      const result = creatingEvent
        ? await cmSession.request("calendar-save", {
          id: draftId, revision: null, title, allDay: false,
          start: day + "T" + start, end: day + "T" + end, location: "", notes: ""
        })
        : planning ? await cmSession.request("planning-save", { id: draftId, kind, title, day, body })
          : await cmSession.request("add", { id: draftId, title, due: day });
      const task = result.tasks?.find(item => item.id === draftId);
      const saved = byId("capture-result");
      (byId("today-window").open ? status : byId("launcher-apps")).before(saved);
      saved.replaceChildren("Saved. ", creatingEvent
        ? eventLink(result.event, day) : planning
          ? link("https://notes.charlesmaus.com/", { item: result.item.id }, result.item.title) : taskLink(task));
      form.reset();
      fields.day.value = today();
      draftId = crypto.randomUUID();
      byId("capture-status").textContent = "";
      dialog.close();
      window.reloadChecklist?.();
      if (planning) window.refreshPlanning?.();
      refresh();
    } catch (error) {
      byId("capture-status").textContent = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
      saving = false;
    }
  };
  retry.onclick = refresh;
  dayPicker.onchange = () => {
    cmCardPages.reset();
    refresh();
  };
  window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.refreshToday = refresh;
  fields.day.value = today();
  byId("today").hidden = false;
  if (new URLSearchParams(location.search).get("add") === "1") byId("quick-add").click();
  cmWindows.first(["today"], () => {
    opened = true;
    refresh();
  });
};
