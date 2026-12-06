"use strict";

window.openCalendarPreview = () => {
  const card = document.getElementById("calendar-preview");
  const status = document.getElementById("calendar-preview-status");
  const list = document.getElementById("calendar-preview-events");
  const reload = document.getElementById("calendar-preview-reload");
  const { today, week, shift, short, summary } = cmCalendar;

  async function load() {
    card.hidden = false;
    reload.hidden = true;
    list.replaceChildren();
    const from = week(today());
    const to = shift(from, 6);
    document.getElementById("calendar-preview-range").textContent =
      short(from) + " – " + short(to) + " · Mountain time";
    status.textContent = "Loading your events…";
    try {
      const { events } = await cmSession.request("calendar-list", { from, to });
      for (const event of events) {
        const item = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = event.title;
        item.append(title, document.createElement("br"), summary(event));
        list.append(item);
      }
      status.textContent = events.length ? "" : "No events this week.";
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    }
  }

  reload.addEventListener("click", load);
  load();
};
