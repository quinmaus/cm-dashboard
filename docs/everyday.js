"use strict";

window.openEveryday = () => {
  let requestedMaintenance = new URLSearchParams(location.search).get("maintenance");
  const byId = id => document.getElementById(id);
  const dialog = byId("everyday-editor");
  const form = byId("everyday-form");
  const fields = byId("everyday-fields");
  const mealWeek = byId("meal-week");
  // Money records live in the Money app. Today still lists bill reminders that open there.
  const labels = { bill: "Bill or subscription", meal: "Meal", maintenance: "Maintenance", errand: "Errand" };
  let model;
  let submit;
  let saving = false;

  function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, handler) {
    const control = el("button", text);
    control.type = "button";
    control.onclick = handler;
    return control;
  }

  function link(href, text) {
    const anchor = el("a", text);
    anchor.href = href;
    return anchor;
  }

  function field(name, text, type, value = "", attributes = {}) {
    const label = el("label", text);
    const control = el(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") control.type = type;
    Object.assign(control, { name, value }, attributes);
    label.append(control);
    fields.append(label);
    return control;
  }

  function select(name, text, choices, value) {
    const label = el("label", text);
    const control = el("select");
    control.name = name;
    for (const [key, label] of choices) control.add(new Option(label, key));
    if (value !== undefined) control.value = value;
    label.append(control);
    fields.append(label);
  }

  const recordAnchor = item => item.type === "bill" ? "https://money.charlesmaus.com/?" +
    new URLSearchParams({ item: item.id, month: item.day.slice(0, 7) }) : "#home-errands-" + item.id;

  function show(title, inputs, handler) {
    if (!model || saving) return;
    byId("everyday-editor-heading").textContent = title;
    byId("everyday-status").textContent = "";
    fields.replaceChildren();
    inputs();
    submit = handler;
    dialog.showModal();
    fields.querySelector("input,select,textarea")?.focus();
  }

  function edit(type, item) {
    const id = item?.id || crypto.randomUUID();
    show((item ? "Edit " : "Add ") + labels[type].toLowerCase(), () => {
      field("title", "Name", "text", item?.title, { required: true, maxLength: 120 });
      const dateText = { meal: "Meal date", maintenance: "Next due date", errand: "Planned date" };
      field("day", dateText[type], "date", item?.day ?? model.today, { required: true });
      if (type === "meal") {
        field("ingredients", "Ingredients, one per line", "textarea", item?.ingredients.join("\n"), { required: true, maxLength: 2000, rows: 6 });
        return;
      }
      if (!["maintenance", "errand"].includes(type)) return;
      select("taskId", "Link a personal checklist task",
        [["", "None"], ...model.tasks.map(task => [task.id, task.title])], item?.link?.id || "");
      if (type === "errand") {
        field("place", "Place", "text", item?.place, { maxLength: 100 });
        select("priority", "Priority", [["High", "High"], ["Normal", "Normal"], ["Low", "Low"]], item?.priority || "Normal");
      } else {
        select("mode", "Repeat", [["fixed", "Fixed schedule"], ["completion", "After completion"]], item?.mode || "completion");
        field("every", "Interval (days)", "number", item?.every ?? 90, { required: true, min: "1", max: "3650" });
        field("purchase", "Purchase date", "date", item?.purchase);
        field("warranty", "Warranty expiration", "date", item?.warranty);
        field("reference", "Reference number", "text", item?.reference, { maxLength: 120 });
      }
    }, async value => {
      if (value.every !== undefined) value.every = Number(value.every);
      if (value.ingredients !== undefined) value.ingredients = [...new Set(value.ingredients.split("\n").map(line => line.trim()).filter(Boolean))];
      await cmSession.request("everyday-save", { ...value, type, id, revision: item?.revision });
      if (type === "meal") mealWeek.value = cmCalendar.week(value.day);
    });
  }

  async function complete(item, control, entryId) {
    if (saving) return;
    control.disabled = saving = true;
    try {
      await cmSession.request("everyday-complete", { id: item.id, occurrence: item.day, entryId });
      await refresh();
    } catch (error) {
      byId("home-status").textContent = error.message;
    } finally {
      saving = control.disabled = false;
    }
  }

  async function transfer(item) {
    const { spaces } = await cmSession.request("spaces-list");
    if (!spaces.length) throw new Error("Join or create a Group Space to use its shared grocery list.");
    const entryId = crypto.randomUUID();
    show("Add selected ingredients", () => {
      select("spaceId", "Shared grocery list", spaces.map(space => [space.id, space.title]));
      for (const ingredient of item.ingredients) {
        const check = field("ingredient", ingredient, "checkbox", ingredient);
        check.checked = true;
      }
    }, async value => {
      const ingredients = new FormData(form).getAll("ingredient");
      const { space } = await cmSession.request("everyday-groceries", { id: item.id, entryId, spaceId: value.spaceId, ingredients });
      await window.refreshSpaces?.();
      const target = link("/?" + new URLSearchParams({ space: space.id }) + "#spaces", "Open " + space.title + " groceries");
      byId("home-status").replaceChildren("Ingredients added. ", target);
    });
  }

  function record(item, text) {
    const row = el("li");
    row.id = recordAnchor(item).slice(1);
    row.append(el("strong", item.title), el("p", text));
    if (labels[item.type] && item.type !== "bill") row.append(button("Edit", () => edit(item.type, item)));
    return row;
  }

  function section(parent, title, rows, empty) {
    const list = el("ul");
    list.append(...(rows.length ? rows : [el("li", empty)]));
    parent.append(el("h3", title), list);
  }

  function renderHome(items) {
    const parent = byId("home-items");
    parent.replaceChildren();
    const from = cmCalendar.week(mealWeek.value || model.today);
    const to = cmCalendar.shift(from, 6);
    const meals = items.filter(item => item.type === "meal" && item.day >= from && item.day <= to)
      .sort((a, b) => a.day.localeCompare(b.day)).map(item => {
      const row = record(item, item.day + " · " + item.ingredients.join(", "));
      row.append(button("Add to shared groceries", () => transfer(item).catch(error => { byId("home-status").textContent = error.message; })));
      return row;
    });
    section(parent, "Meal plan", meals, "No meals planned.");
    for (const [type, heading, extra] of [
      ["maintenance", "Maintenance", item => [item.purchase && "Purchased " + item.purchase,
        item.warranty && "Warranty expires " + item.warranty, item.reference].filter(Boolean).join(" · ")],
      ["errand", "Errands by place", item => [item.place, item.priority + " priority"].filter(Boolean).join(" · ")]
    ]) {
      const sorted = items.filter(item => item.type === type).sort((a, b) =>
        (a.place || "").localeCompare(b.place || "") || a.day.localeCompare(b.day));
      const rows = sorted.map(item => {
        const row = record(item, [item.done ? "Completed" : "Due " + item.day, extra(item)].filter(Boolean).join(" · "));
        if (item.link) row.append(link("https://checklist.charlesmaus.com/?" + new URLSearchParams({ task: item.link.id }), "Open linked task"));
        if (!item.done) {
          const entryId = crypto.randomUUID();
          row.append(button("Complete " + type, event => complete(item, event.currentTarget, entryId)));
        }
        const history = items.filter(entry => entry.type === "completion" && entry.parentId === item.id);
        if (history.length) {
          const detail = el("details");
          detail.append(el("summary", "Completion history"));
          for (const entry of history.sort((a, b) => b.day.localeCompare(a.day))) {
            detail.append(el("p", "Due " + entry.due + " · Completed " + entry.day));
          }
          row.append(detail);
        }
        return row;
      });
      section(parent, heading, rows, type === "errand" ? "No errands planned." : "No maintenance scheduled.");
    }
  }

  function renderToday({ items, today }) {
    const list = byId("everyday-today");
    list.replaceChildren();
    const soon = cmCalendar.shift(today, 4);
    const dated = items.filter(item => ["bill", "maintenance", "errand", "meal"].includes(item.type) && !item.done &&
      (item.type === "bill" ? cmCalendar.shift(item.day, -item.lead) <= soon : item.day <= soon));
    for (const item of dated.sort((a, b) => a.day.localeCompare(b.day))) {
      const row = el("li");
      const title = item.type === "bill" && !model.preferences.showBillTitles ? "Bill reminder" : item.title;
      const anchor = link(recordAnchor(item), title);
      if (item.type === "meal") anchor.onclick = () => {
        mealWeek.value = cmCalendar.week(item.day);
        renderHome(items);
      };
      row.append(anchor, " · " + labels[item.type] + " · " + item.day);
      if (item.link) row.append(" · ", link("https://checklist.charlesmaus.com/?" +
        new URLSearchParams({ task: item.link.id }), "Open linked task"));
      list.append(row);
    }
  }

  async function refresh() {
    model = await cmSession.request("everyday-list");
    if (!mealWeek.value) mealWeek.value = cmCalendar.week(model.today);
    renderHome(model.items);
    if (requestedMaintenance) {
      byId("home-errands-" + requestedMaintenance)?.scrollIntoView({ block: "center" });
      requestedMaintenance = null;
    }
    renderToday(model);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    const save = event.submitter;
    save.disabled = saving = true;
    const status = byId("everyday-status");
    status.textContent = "Saving…";
    try {
      await submit(Object.fromEntries(new FormData(form)));
      await refresh();
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = saving = false;
    }
  };
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  byId("everyday-close").onclick = () => { if (!saving) dialog.close(); };
  mealWeek.onchange = () => { if (model) renderHome(model.items); };
  for (const type of ["meal", "maintenance", "errand"]) {
    byId("home-actions").append(button("Add " + labels[type].toLowerCase(), () => edit(type)));
  }
  byId("home-actions").append(link("#spaces", "Shared groceries"));
  for (const id of ["home-errands", "home-nav"]) byId(id).hidden = false;
  refresh().catch(error => { byId("home-status").textContent = error.message; });
};
