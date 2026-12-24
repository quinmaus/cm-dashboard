"use strict";

// Notes & Routines lives at notes.charlesmaus.com. Forward older dashboard
// links, such as the ones Calendar and Checklist still create.
(() => {
  const params = new URLSearchParams(location.search);
  const forwarded = new URLSearchParams();
  if (params.has("planning")) forwarded.set("item", params.get("planning"));
  for (const key of ["forTask", "forEvent"]) if (params.has(key)) forwarded.set(key, params.get(key));
  if (forwarded.size || location.hash === "#planning") {
    location.replace("https://notes.charlesmaus.com/" + (forwarded.size ? "?" + forwarded : ""));
  }
})();

// Today keeps the reminders and routines that need attention.
window.openPlanning = () => {
  const byId = id => document.getElementById(id);
  const due = byId("planning-due");
  const notes = "https://notes.charlesmaus.com/";
  let working = false;

  function node(tag, text) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function change(item, action) {
    const control = node("button", "Complete");
    if (action === "complete") cmHomeItem.done(control);
    else cmHomeItem.later(control, "Snooze until ", "tomorrow");
    control.type = "button";
    control.onclick = async () => {
      if (working) return;
      working = control.disabled = true;
      try {
        await cmSession.request("planning-" + action, { id: item.id, day: item.day });
        await refresh();
      } catch (error) {
        control.after(node("small", " " + error.message));
      } finally {
        working = control.disabled = false;
      }
    };
    return control;
  }

  async function refresh() {
    const { items, today } = await cmSession.request("planning-list");
    due.replaceChildren();
    for (const item of items.filter(item => item.day && !item.paused && !item.done &&
      (item.snoozed || "") <= today && cmCalendar.shift(item.day, -(item.lead || 0)) <= today)
      .sort((a, b) => a.day.localeCompare(b.day))) {
      const row = node("li");
      const anchor = node("a", item.title);
      anchor.href = notes + "?" + new URLSearchParams({ item: item.id });
      row.append(anchor, cmHomeItem.note(item.day > today ? "Due " + cmHomeItem.day(item.day) : item.day < today ? "Overdue" : "Today"));
      if (item.day <= today) row.append(change(item, "complete"));
      row.append(change(item, "snooze"));
      due.append(row);
    }
    if (!due.children.length) due.append(node("li", "No reminders or routines need attention."));
    byId("planning-today").hidden = false;
  }

  // Without access the section stays hidden, as it did before.
  window.refreshPlanning = () => refresh().catch(() => {});
  window.refreshPlanning();
};
