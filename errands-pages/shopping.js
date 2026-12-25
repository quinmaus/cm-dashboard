"use strict";

// The personal shopping list, shared by Recipes & Meals and Home & Errands.
// Copy this file and shopping.css unchanged between recipes-pages and errands-pages.
window.cmShopping = (() => {
  // Puts the list in a section and returns show(items), which draws it. Without items, it says that
  // the list can't be reached and allows no changes.
  function mount(section, report) {
    const form = document.createElement("form");
    form.className = "shopping-add";
    const input = document.createElement("input");
    Object.assign(input, { type: "text", maxLength: 100, required: true, placeholder: "Add an item" });
    input.setAttribute("aria-label", "Add an item to the shopping list");
    const submit = document.createElement("button");
    submit.className = "primary";
    submit.textContent = "Add";
    form.append(input, submit);
    const list = document.createElement("ul");
    list.className = "shopping-items";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "Clear checked items";
    section.append(form, list, clear);
    let items = [];
    let latest = 0;

    // Shows the change at once, then what was saved. Only the newest answer counts, so checking
    // several items quickly doesn't undo the later ones for a moment.
    async function change(action, value, next) {
      const turn = ++latest;
      show(next);
      try {
        const { shopping } = await cmSession.request("shopping-" + action, value);
        if (turn === latest) show(shopping);
      } catch (error) {
        report(error.message);
        const { shopping } = await cmSession.request("shopping-list").catch(() => ({}));
        if (shopping && turn === latest) show(shopping);
      }
    }

    function show(next) {
      form.hidden = !next;
      items = next || [];
      // The same item from two meals is one row, such as "2 eggs × 2".
      const groups = new Map();
      for (const item of items) {
        const key = item.done + item.title.toLowerCase();
        if (!groups.has(key)) groups.set(key, { title: item.title, done: item.done, ids: [] });
        groups.get(key).ids.push(item.id);
      }
      const focused = list.contains(document.activeElement) && document.activeElement.dataset.key;
      const rows = [...groups.values()].sort((a, b) => a.done - b.done).map(({ title, done, ids }) => {
        const row = document.createElement("li");
        row.classList.toggle("done", done);
        const label = document.createElement("label");
        const check = document.createElement("input");
        Object.assign(check, { type: "checkbox", checked: done });
        check.dataset.key = "check" + ids[0];
        check.onchange = () => change("check", { ids, done: !done },
          items.map(item => ids.includes(item.id) ? { ...item, done: !done } : item));
        const name = document.createElement("span");
        name.textContent = title + (ids.length > 1 ? " × " + ids.length : "");
        label.append(check, name);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", "Remove " + title);
        remove.onclick = () => change("remove", { ids }, items.filter(item => !ids.includes(item.id)));
        row.append(label, remove);
        return row;
      });
      if (!rows.length) {
        const empty = document.createElement("li");
        empty.textContent = next ? "Nothing on the list." : "Your shopping list can’t be reached right now.";
        rows.push(empty);
      }
      list.replaceChildren(...rows);
      if (focused) list.querySelector('[data-key="' + focused + '"]')?.focus();
      clear.hidden = !items.some(item => item.done);
    }

    form.onsubmit = event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title) return;
      const item = { id: crypto.randomUUID(), title };
      input.value = "";
      input.focus();
      change("add", { items: [item] }, [...items, { ...item, done: false }]);
    };
    clear.onclick = () => change("clear", {}, items.filter(item => !item.done));
    show([]);
    return { show };
  }

  return { mount };
})();
