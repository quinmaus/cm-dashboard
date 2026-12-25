"use strict";

// The Countdowns card on Today. It stays hidden while nothing is close enough to show.
window.openCountdowns = () => {
  const card = document.getElementById("countdowns-today");
  const list = document.getElementById("countdowns-soon");
  const LIMIT = 8;
  let generation = 0;

  function piece(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function tile(entry) {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = "https://countdowns.charlesmaus.com/?" + new URLSearchParams({ item: entry.id });
    const [number, unit] = cmCountdowns.count(entry.left);
    const days = piece("strong", number, "countdown-days");
    if (unit) days.append(" ", piece("small", unit));
    const icon = piece("span", entry.icon, "countdown-icon");
    icon.setAttribute("aria-hidden", "true");
    const day = cmCountdowns.format(entry.day, { weekday: "short", month: "short", day: "numeric" });
    link.append(icon, " ", days, " ", piece("span", entry.title, "countdown-title"), " ",
      piece("small", day + (entry.note ? " · " + entry.note : "")));
    row.append(link);
    return row;
  }

  async function refresh() {
    if (window.cmAppAccess?.countdowns === false) return;
    const request = ++generation;
    try {
      const data = await cmSession.request("countdowns-list");
      if (request !== generation) return;
      const shown = cmCountdowns.entries(data).filter(cmCountdowns.onToday);
      list.replaceChildren(...shown.slice(0, LIMIT).map(tile));
      if (shown.length > LIMIT) {
        const more = piece("a", "See " + (shown.length - LIMIT) + " more");
        more.href = "https://countdowns.charlesmaus.com/";
        const row = document.createElement("li");
        row.className = "countdown-more";
        row.append(more);
        list.append(row);
      }
      card.hidden = !shown.length;
    } catch { /* Without access, or without a connection, the card stays as it was. */ }
  }

  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  refresh();
};
