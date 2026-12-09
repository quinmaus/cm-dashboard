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
    const from = today();
    const weekStart = week(from);
    const to = shift(weekStart, 6);
    document.getElementById("calendar-preview-range").textContent =
      short(weekStart) + " – " + short(to) + " · Mountain time";
    status.textContent = "Loading your events…";
    try {
      const { events } = await cmSession.request("calendar-list", { from, to });
      const time = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Denver", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).format(new Date());
      const upcoming = events.filter(event => event.allDay ? event.end >= from : event.end > from + "T" + time);
      for (const event of upcoming) {
        const item = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = event.title;
        item.append(title, document.createElement("br"), summary(event));
        list.append(item);
      }
      status.textContent = upcoming.length ? "" : "No upcoming events this week.";
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    }
  }

  reload.addEventListener("click", load);
  load();
};
