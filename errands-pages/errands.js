"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const labels = { meal: "Meal", maintenance: "Maintenance", errand: "Errand" };
const query = new URLSearchParams(location.search);
let requested = query.get("item");
let week = /^\d{4}-\d{2}-\d{2}$/.test(query.get("week") || "") ? query.get("week") : "";
let model, submit, saving = false;
const shoppingCard = el("section");
shoppingCard.className = "card";
shoppingCard.dataset.block = "shopping";
shoppingCard.append(el("h2", "Shopping list"));
const shopping = cmShopping.mount(shoppingCard, message => { status.textContent = message; });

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
  for (const [key, title] of choices) control.add(new Option(title, key));
  if (value !== undefined) control.value = value;
  label.append(control);
  fields.append(label);
}

function show(title, inputs, handler) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  fields.replaceChildren();
  inputs();
  submit = handler;
  editor.showModal();
  fields.querySelector("input,select,textarea")?.focus();
}

function edit(type, item) {
  const id = item?.id || crypto.randomUUID();
  show((item ? "Edit " : "Add ") + labels[type].toLowerCase(), () => {
    field("title", "Name", "text", item?.title, { required: true, maxLength: 120 });
    const dateText = { meal: "Meal date", maintenance: "Next due date", errand: "Planned date" };
    field("day", dateText[type], "date", item?.day ?? (type === "meal" && week > model.today ? week : model.today), { required: true });
    if (type === "meal") {
      field("ingredients", "Ingredients, one per line", "textarea", item?.ingredients.join("\n"), { required: true, maxLength: 2000, rows: 6 });
      return;
    }
    select("taskId", "Link a personal checklist task",
      [["", "None"], ...model.tasks.map(task => [task.id, task.title])], item?.link?.id || "");
    if (type === "errand") {
      field("place", "Place", "text", item?.place, { maxLength: 100 });
      select("priority", "Priority", [["High", "High"], ["Normal", "Normal"], ["Low", "Low"]], item?.priority ||
        { high: "High", normal: "Normal", low: "Low" }[cmLayout.setting("priority")]);
    } else {
      select("mode", "Repeat", [["fixed", "Fixed schedule"], ["completion", "After completion"]], item?.mode || "completion");
      field("every", "Interval (days)", "number", item?.every ?? cmLayout.setting("every"), { required: true, min: "1", max: "3650" });
      field("purchase", "Purchase date", "date", item?.purchase);
      field("warranty", "Warranty expiration", "date", item?.warranty);
      field("reference", "Reference number", "text", item?.reference, { maxLength: 120 });
    }
  }, async value => {
    if (value.every !== undefined) value.every = Number(value.every);
    if (value.ingredients !== undefined) value.ingredients = [...new Set(value.ingredients.split("\n").map(line => line.trim()).filter(Boolean))];
    await cmSession.request("everyday-save", { ...value, type, id, revision: item?.revision });
    if (type === "meal") week = cmCalendar.week(value.day);
  });
}

async function complete(item, control, entryId) {
  if (saving) return;
  control.disabled = saving = true;
  try {
    await cmSession.request("everyday-complete", { id: item.id, occurrence: item.day, entryId });
    await refresh();
  } catch (error) {
    status.textContent = error.message;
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
    const group = el("fieldset");
    group.append(el("legend", "Ingredients"));
    for (const ingredient of item.ingredients) {
      const label = el("label");
      label.className = "errands-check";
      const check = el("input");
      Object.assign(check, { type: "checkbox", name: "ingredient", value: ingredient, checked: true });
      label.append(check, ingredient);
      group.append(label);
    }
    fields.append(group);
  }, async value => {
    const ingredients = new FormData(form).getAll("ingredient");
    if (!ingredients.length) throw new Error("Select at least one ingredient.");
    const { space } = await cmSession.request("everyday-groceries", { id: item.id, entryId, spaceId: value.spaceId, ingredients });
    status.replaceChildren("Ingredients added. ", link("https://login.charlesmaus.com/?" +
      new URLSearchParams({ space: space.id }) + "#spaces", "Open " + space.title + " groceries"));
  });
}

function record(item, text) {
  const row = el("li");
  row.id = "item-" + item.id;
  row.append(el("strong", item.title), el("p", text));
  row.append(button("Edit", () => edit(item.type, item)));
  return row;
}

function section(block, title, rows, empty, before = []) {
  const card = el("section");
  card.className = "card";
  card.dataset.block = block;
  const list = el("ul");
  list.append(...(rows.length ? rows : [el("li", empty)]));
  card.append(el("h2", title), ...before, list);
  byId("items").append(card);
}

function weekPicker() {
  const bar = el("div");
  bar.className = "errands-week";
  const label = el("label", "Week of ");
  const input = el("input");
  Object.assign(input, { type: "date", value: week });
  input.onchange = () => { if (input.value) { week = cmCalendar.week(input.value); render(); } };
  label.append(input);
  const move = (text, name, days) => {
    const control = button(text, () => { week = cmCalendar.shift(week, days); render(); });
    control.setAttribute("aria-label", name);
    return control;
  };
  bar.append(move("‹", "Previous week", -7), label, move("›", "Next week", 7),
    button("This week", () => { week = cmCalendar.week(model.today); render(); }));
  return bar;
}

function render() {
  const { items, today } = model;
  byId("items").replaceChildren();
  const to = cmCalendar.shift(week, 6);
  const meals = items.filter(item => item.type === "meal" && item.day >= week && item.day <= to)
    .sort((a, b) => a.day.localeCompare(b.day)).map(item => {
      const row = record(item, cmCalendar.format(item.day, { weekday: "short", month: "short", day: "numeric" }) +
        (item.ingredients.length ? " · " + item.ingredients.join(", ") : ""));
      if (item.ingredients.length) row.append(button("Add to shared groceries", () => transfer(item).catch(error => { status.textContent = error.message; })));
      return row;
    });
  section("meal", "Meal plan", meals, "No meals planned this week.", [weekPicker()]);
  for (const [type, heading, extra, empty] of [
    ["maintenance", "Maintenance", item => [item.purchase && "Purchased " + item.purchase,
      item.warranty && "Warranty expires " + item.warranty, item.reference].filter(Boolean).join(" · "), "No maintenance scheduled."],
    ["errand", "Errands by place", item => [item.place, item.priority + " priority"].filter(Boolean).join(" · "), "No errands planned."]
  ]) {
    // Open items first, then by place and due date. Completed errands sink to the bottom.
    const sorted = items.filter(item => item.type === type).sort((a, b) => Number(Boolean(a.done)) - Number(Boolean(b.done)) ||
      (a.place || "").localeCompare(b.place || "") || a.day.localeCompare(b.day));
    const rows = sorted.map(item => {
      const late = !item.done && item.day < today;
      const row = record(item, [item.done ? "Completed" : (late ? "Overdue · due " : "Due ") + item.day, extra(item)].filter(Boolean).join(" · "));
      if (late) row.classList.add("overdue");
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
    section(type, heading, rows, empty);
  }
  byId("items").append(shoppingCard);
  window.cmLayout?.arrange();
  if (requested) {
    const target = byId("item-" + requested);
    requested = null;
    if (target) {
      target.classList.add("highlight");
      target.scrollIntoView({ block: "center" });
    }
  }
}

async function refresh() {
  // The list is extra here, so a problem with it doesn't stop the page.
  const [records, list] = await Promise.all([cmSession.request("everyday-list"), cmSession.request("shopping-list").catch(() => null)]);
  model = records;
  if (list) shopping.show(list.shopping);
  if (!week) {
    const meal = requested && model.items.find(item => item.id === requested && item.type === "meal");
    week = cmCalendar.week(meal ? meal.day : model.today);
  }
  render();
}

form.onsubmit = async event => {
  event.preventDefault();
  if (saving) return;
  const save = event.submitter;
  save.disabled = saving = true;
  const feedback = byId("editor-status");
  feedback.textContent = "Saving…";
  try {
    await submit(Object.fromEntries(new FormData(form)));
    await refresh();
    editor.close();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    save.disabled = saving = false;
  }
};
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").onclick = () => { if (!saving) editor.close(); };
for (const type of Object.keys(labels)) byId("actions").append(button("Add " + labels[type].toLowerCase(), () => edit(type)));
byId("actions").append(link("https://login.charlesmaus.com/#spaces", "Shared groceries"));

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Home & Errands is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  await refresh();
  byId("errands-workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
