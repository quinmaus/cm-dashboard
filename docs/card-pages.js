"use strict";

// Shows the Today cards a few items at a time, with arrows to flip between pages.
// It watches the lists, so the scripts that fill them don't need to know about pages.
window.cmCardPages = (() => {
  const storageKey = "cm-apps.items-per-card";
  const picker = document.getElementById("today-limit");
  const cards = [];

  function savedLimit() {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }

  function setup(list) {
    const title = list.parentElement.querySelector("h2");
    const pager = document.createElement("div");
    pager.className = "card-pager";
    pager.hidden = true;
    pager.setAttribute("role", "group");
    pager.setAttribute("aria-label", title.textContent + " pages");
    const count = document.createElement("span");
    count.setAttribute("role", "status");
    const card = { page: 0, render };

    function arrow(symbol, label, step) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = symbol;
      button.setAttribute("aria-label", label);
      button.onclick = () => {
        card.page += step;
        render();
        // A disabled button drops keyboard focus, so hand it to the other arrow.
        if (button.disabled) (button === previous ? next : previous).focus();
      };
      return button;
    }
    const previous = arrow("‹", "Previous page", -1);
    const next = arrow("›", "Next page", 1);
    pager.append(previous, count, next);
    title.after(pager);

    function render() {
      const rows = Array.from(list.children);
      const limit = Number(picker.value) || Math.max(rows.length, 1);
      const last = Math.max(Math.ceil(rows.length / limit) - 1, 0);
      card.page = Math.min(card.page, last);
      const start = card.page * limit;
      rows.forEach((row, index) => { row.hidden = index < start || index >= start + limit; });
      pager.hidden = !last;
      previous.disabled = card.page === 0;
      next.disabled = card.page === last;
      const end = Math.min(start + limit, rows.length);
      const text = (start + 1 === end ? end : start + 1 + "–" + end) + " of " + rows.length;
      if (count.textContent !== text) count.textContent = text;
    }

    new MutationObserver(render).observe(list, { childList: true });
    cards.push(card);
    render();
  }

  function reset() {
    for (const card of cards) {
      card.page = 0;
      card.render();
    }
  }

  const saved = savedLimit();
  const chosen = Array.from(picker.options).some(option => option.value === saved);
  if (chosen) picker.value = saved;
  picker.onchange = () => {
    try {
      localStorage.setItem(storageKey, picker.value);
    } catch { /* The choice still applies until the page is closed. */ }
    reset();
  };
  for (const id of ["today-events", "today-tasks", "waiting", "school-due"]) setup(document.getElementById(id));
  // Someone's own choice wins over the one in App manager.
  if (!chosen) cmLayout.follow("items", value => { picker.value = value; reset(); }, { opening: true });
  return { reset };
})();
