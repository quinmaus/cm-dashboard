"use strict";

// Shared pieces of the phone layout of the homepage. On computers these look like plain text and buttons.
window.cmHomeItem = {
  // Text after an item's title. Phones show it on its own line, without the leading dot.
  note(...content) {
    const note = document.createElement("span");
    note.className = "item-note";
    const dot = document.createElement("span");
    dot.className = "item-dot";
    dot.textContent = " · ";
    note.append(dot, ...content);
    return note;
  },
  // Phones show this as a circle to tap.
  done(button) {
    button.classList.add("item-done");
    button.setAttribute("aria-label", button.textContent);
    return button;
  },
  // Phones leave out the first words, so "Move to tomorrow" fits beside the title as "Tomorrow".
  later(button, prefix, rest) {
    button.classList.add("item-later");
    button.setAttribute("aria-label", prefix + rest);
    const start = document.createElement("span");
    start.className = "item-prefix";
    start.textContent = prefix;
    button.replaceChildren(start, rest);
    return button;
  },
  day: day => cmLayout.phone.matches ? cmCalendar.format(day, { weekday: "short", month: "short", day: "numeric" }) : day
};
