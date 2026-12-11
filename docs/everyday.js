"use strict";

window.openEveryday = () => {
  let requestedMaintenance = new URLSearchParams(location.search).get("maintenance");
  const byId = id => document.getElementById(id);
  const dialog = byId("everyday-editor");
  const form = byId("everyday-form");
  const fields = byId("everyday-fields");
  const month = byId("money-month");
  const mealWeek = byId("meal-week");
  const showTitles = byId("money-show-titles");
  const moneyTypes = ["bill", "goal", "spending", "payment", "contribution"];
  const labels = { bill: "Bill or subscription", goal: "Savings goal", spending: "Spending entry",
    meal: "Meal", maintenance: "Maintenance", errand: "Errand" };
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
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

  function cents(value) {
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
    if (!match) throw new Error("Enter an amount with up to two decimal places.");
    return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  }
  const dollars = amount => usd.format(amount / 100);
  const entryAmount = (label, amount) => field("amount", label, "number",
    amount ? (amount / 100).toFixed(2) : "", { required: true, min: "0.01", step: "0.01" });
  const recordAnchor = item => (moneyTypes.includes(item.type) ? "#money" : "#home-errands") + "-" + item.id;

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
      const dateText = { bill: "Next due date", goal: "Target date (optional)", spending: "Date",
        meal: "Meal date", maintenance: "Next due date", errand: "Planned date" };
      field("day", dateText[type], "date", item?.day ?? (type === "goal" ? "" : model.today), { required: type !== "goal" });
      if (moneyTypes.includes(type)) entryAmount(type === "bill" ? "Expected amount (USD)" : type === "goal" ? "Target (USD)" : "Amount (USD)", item?.amount);
      if (type === "bill") {
        select("frequency", "Frequency", [["once", "Once"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"]],
          item?.frequency || "monthly");
        field("lead", "Remind before (days)", "number", item?.lead ?? 0, { min: "0", max: "30", required: true });
      }
      if (type === "spending") field("category", "Category", "text", item?.category, { maxLength: 60, required: true });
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
      if (value.amount !== undefined) value.amount = cents(value.amount);
      if (value.lead !== undefined) value.lead = Number(value.lead);
      if (value.every !== undefined) value.every = Number(value.every);
      if (value.ingredients !== undefined) value.ingredients = [...new Set(value.ingredients.split("\n").map(line => line.trim()).filter(Boolean))];
      await cmSession.request("everyday-save", { ...value, type, id, revision: item?.revision });
      if (type === "meal") mealWeek.value = cmCalendar.week(value.day);
      if (type === "bill" || type === "spending") month.value = value.day.slice(0, 7);
    });
  }

  function transaction(item) {
    const pay = item.type === "bill";
    const entryId = crypto.randomUUID();
    show(pay ? "Record payment" : "Add contribution", () => {
      entryAmount(pay ? "Actual amount paid (USD)" : "Amount saved (USD)", pay ? item.amount : undefined);
      field("day", pay ? "Payment date" : "Contribution date", "date", model.today, { required: true });
    }, value => cmSession.request(pay ? "everyday-pay" : "everyday-contribute", {
      id: item.id, entryId, occurrence: item.day, day: value.day, amount: cents(value.amount)
    }));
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
    if (labels[item.type]) row.append(button("Edit", () => edit(item.type, item)));
    return row;
  }

  function section(parent, title, rows, empty) {
    const list = el("ul");
    list.append(...(rows.length ? rows : [el("li", empty)]));
    parent.append(el("h3", title), list);
  }

  function renderMoney(items) {
    const parent = byId("money-items");
    parent.replaceChildren();
    const selected = month.value;
    const inMonth = item => item.day?.slice(0, 7) === selected;
    const bills = items.filter(item => item.type === "bill" && !item.done && inMonth(item))
      .sort((a, b) => a.day.localeCompare(b.day)).map(item => {
        const row = record(item, item.day + " · " + dollars(item.amount) + " estimated · " + item.frequency);
        row.append(button("Record payment", () => transaction(item)));
        return row;
      });
    section(parent, "Upcoming bills and renewals", bills, "No outstanding bills for this month.");
    const paid = items.filter(item => item.type === "payment" && inMonth(item));
    section(parent, "Paid · " + dollars(paid.reduce((sum, item) => sum + item.amount, 0)),
      paid.map(item => record(item, item.day + " · " + dollars(item.amount) + " paid · " + dollars(item.estimate) + " estimated")), "No payments this month.");
    const spending = items.filter(item => item.type === "spending" && inMonth(item));
    const totals = new Map();
    for (const item of spending) totals.set(item.category, (totals.get(item.category) || 0) + item.amount);
    section(parent, "Spending · " + dollars(spending.reduce((sum, item) => sum + item.amount, 0)),
      spending.map(item => record(item, item.day + " · " + item.category + " · " + dollars(item.amount))), "No spending entries this month.");
    for (const [category, total] of totals) parent.append(el("p", category + " · " + dollars(total)));
    const goals = items.filter(item => item.type === "goal").map(item => {
      const saved = items.filter(entry => entry.type === "contribution" && entry.parentId === item.id)
        .reduce((sum, entry) => sum + entry.amount, 0);
      const row = record(item, dollars(saved) + " saved · " + dollars(Math.max(0, item.amount - saved)) + " remaining" +
        (item.day ? " · Target " + item.day : ""));
      row.append(button("Add contribution", () => transaction(item)));
      return row;
    });
    section(parent, "Savings goals", goals, "No savings goals yet.");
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
      if (item.type === "bill") anchor.onclick = () => {
        month.value = item.day.slice(0, 7);
        renderMoney(items);
        anchor.href = recordAnchor(item);
      };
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
    if (!month.value) month.value = model.today.slice(0, 7);
    if (!mealWeek.value) mealWeek.value = cmCalendar.week(model.today);
    showTitles.checked = model.preferences.showBillTitles;
    renderMoney(model.items);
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
  month.onchange = () => { if (model) { renderMoney(model.items); renderToday(model); } };
  mealWeek.onchange = () => { if (model) renderHome(model.items); };
  showTitles.onchange = async () => {
    if (!model) return;
    showTitles.disabled = true;
    try {
      model.preferences = await cmSession.request("everyday-preferences", { showBillTitles: showTitles.checked });
      renderToday(model);
    } catch (error) {
      showTitles.checked = model.preferences.showBillTitles;
      byId("money-status").textContent = error.message;
    } finally { showTitles.disabled = false; }
  };
  for (const type of Object.keys(labels)) {
    byId(moneyTypes.includes(type) ? "money-actions" : "home-actions").append(
      button("Add " + labels[type].toLowerCase(), () => edit(type)));
  }
  byId("home-actions").append(link("#spaces", "Shared groceries"));
  byId("money-actions").append(button("Export money records", () => {
    if (!model) return;
    const records = model.items.filter(item => moneyTypes.includes(item.type));
    const blob = new Blob([JSON.stringify({ currency: "USD", records }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const file = link(url, "");
    file.download = "cm-money-" + model.today + ".json";
    file.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }));
  for (const id of ["money", "home-errands", "money-nav", "home-nav"]) byId(id).hidden = false;
  refresh().catch(error => { byId("money-status").textContent = byId("home-status").textContent = error.message; });
};
