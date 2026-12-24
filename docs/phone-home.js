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

// On phones the cards below Today start folded, and a tap on the title opens one.
(() => {
  const params = new URLSearchParams(location.search);
  const cards = document.querySelectorAll(".dashboard-columns .card");

  function open(card, isOpen = true) {
    card.toggleAttribute("data-open", isOpen);
    card.querySelector(".card-toggle").setAttribute("aria-expanded", String(isOpen));
  }

  // Links on this page, and from other apps, can point into a folded card.
  function openTarget(hash) {
    const target = hash.length > 1 && document.getElementById(hash.slice(1));
    const card = target && target.closest(".dashboard-columns .card");
    if (card) open(card);
  }

  for (const card of cards) {
    const heading = card.querySelector("h1, h2");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "card-toggle";
    toggle.setAttribute("aria-labelledby", heading.id ||= "card-heading-" + card.id);
    toggle.onclick = () => open(card, !card.hasAttribute("data-open"));
    heading.after(toggle);
    open(card, false);
  }
  if (params.has("message")) open(document.querySelector(".dashboard-inbox"));
  if (params.has("space")) open(document.getElementById("spaces"));
  openTarget(location.hash);
  document.addEventListener("click", event => {
    const link = event.target.closest('a[href^="#"]');
    if (link) openTarget(link.getAttribute("href"));
  });
  window.addEventListener("hashchange", () => openTarget(location.hash));
})();
