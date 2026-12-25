"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const month = byId("month");
const showTitles = byId("show-titles");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const labels = { bill: "Bill or subscription", goal: "Savings goal", spending: "Spending entry" };
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dollars = amount => usd.format(amount / 100);
const query = new URLSearchParams(location.search);
let requested = query.get("item");
let model, submit, saving = false;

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
  const control = el("input");
  control.type = type;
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

function cents(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error("Enter an amount with up to two decimal places.");
  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}

const entryAmount = (label, amount) => field("amount", label, "number",
  amount ? (amount / 100).toFixed(2) : "", { required: true, min: "0.01", step: "0.01" });

function show(title, inputs, handler) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  fields.replaceChildren();
  inputs();
  submit = handler;
  editor.showModal();
  fields.querySelector("input,select")?.focus();
}

function edit(type, item) {
  const id = item?.id || crypto.randomUUID();
  show((item ? "Edit " : "Add ") + labels[type].toLowerCase(), () => {
    field("title", "Name", "text", item?.title, { required: true, maxLength: 120 });
    const dateText = { bill: "Next due date", goal: "Target date (optional)", spending: "Date" };
    field("day", dateText[type], "date", item?.day ?? (type === "goal" ? "" : model.today), { required: type !== "goal" });
    entryAmount(type === "bill" ? "Expected amount (USD)" : type === "goal" ? "Target (USD)" : "Amount (USD)", item?.amount);
    if (type === "bill") {
      select("frequency", "Frequency", [["once", "Once"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"]],
        item?.frequency || cmLayout.setting("frequency"));
      field("lead", "Remind before (days)", "number", item?.lead ?? cmLayout.setting("lead"), { min: "0", max: "30", required: true });
    }
    if (type === "spending") field("category", "Category", "text", item?.category, { maxLength: 60, required: true });
  }, async value => {
    value.amount = cents(value.amount);
    if (value.lead !== undefined) value.lead = Number(value.lead);
    await cmSession.request("everyday-save", { ...value, type, id, revision: item?.revision });
    if (type === "bill" || type === "spending") month.value = value.day.slice(0, 7);
  });
}

const savedFor = goal => model.items.filter(entry => entry.type === "contribution" && entry.parentId === goal.id)
  .reduce((sum, entry) => sum + entry.amount, 0);

function transaction(item) {
  const pay = item.type === "bill";
  const entryId = crypto.randomUUID();
  show(pay ? "Record payment" : "Add contribution", () => {
    entryAmount(pay ? "Actual amount paid (USD)" : "Amount saved (USD)", pay ? item.amount : undefined);
    field("day", pay ? "Payment date" : "Contribution date", "date", model.today, { required: true });
  }, async value => {
    const amount = cents(value.amount);
    const saved = pay ? 0 : savedFor(item);
    await cmSession.request(pay ? "everyday-pay" : "everyday-contribute", {
      id: item.id, entryId, occurrence: item.day, day: value.day, amount
    });
    // Paying a bill already gets confetti. A goal does once it's reached.
    if (!pay && saved < item.amount && saved + amount >= item.amount) window.cmConfetti?.rain();
  });
}

function record(item, text) {
  const row = el("li");
  row.id = "item-" + item.id;
  row.append(el("strong", item.title), el("p", text));
  if (labels[item.type]) row.append(button("Edit", () => edit(item.type, item)));
  return row;
}

function section(block, title, rows, empty, extra = []) {
  const card = el("section");
  card.className = "card";
  card.dataset.block = block;
  const list = el("ul");
  list.append(...(rows.length ? rows : [el("li", empty)]));
  card.append(el("h2", title), list, ...extra);
  byId("items").append(card);
}

function render() {
  const { items } = model;
  byId("items").replaceChildren();
  const inMonth = item => item.day?.slice(0, 7) === month.value;
  // Unpaid bills from earlier months stay visible on the current month until they're recorded.
  const thisMonth = month.value === model.today.slice(0, 7);
  const carried = item => thisMonth && item.day < month.value;
  const bills = items.filter(item => item.type === "bill" && !item.done && (inMonth(item) || carried(item)))
    .sort((a, b) => a.day.localeCompare(b.day)).map(item => {
      const late = item.day < model.today;
      const row = record(item, (late ? "Overdue · due " : "") + item.day + " · " + dollars(item.amount) + " estimated · " + item.frequency);
      if (late) row.classList.add("overdue");
      row.append(" ", button("Record payment", () => transaction(item)));
      return row;
    });
  section("bills", "Upcoming bills and renewals", bills, "No outstanding bills for this month.");
  const paid = items.filter(item => item.type === "payment" && inMonth(item));
  section("paid", "Paid · " + dollars(paid.reduce((sum, item) => sum + item.amount, 0)),
    paid.map(item => record(item, item.day + " · " + dollars(item.amount) + " paid · " + dollars(item.estimate) + " estimated")),
    "No payments this month.");
  const spending = items.filter(item => item.type === "spending" && inMonth(item))
    .sort((a, b) => a.day.localeCompare(b.day));
  const totals = new Map();
  for (const item of spending) totals.set(item.category, (totals.get(item.category) || 0) + item.amount);
  const summary = el("div");
  summary.className = "money-totals";
  if (totals.size) summary.append(el("h3", "By category"));
  for (const [category, total] of [...totals].sort((a, b) => b[1] - a[1])) summary.append(el("p", category + " · " + dollars(total)));
  section("spending", "Spending · " + dollars(spending.reduce((sum, item) => sum + item.amount, 0)),
    spending.map(item => record(item, item.day + " · " + item.category + " · " + dollars(item.amount))),
    "No spending entries this month.", [summary]);
  const goals = items.filter(item => item.type === "goal").map(item => {
    const saved = savedFor(item);
    const row = record(item, dollars(saved) + " saved · " + dollars(Math.max(0, item.amount - saved)) + " remaining" +
      (item.day ? " · Target " + item.day : ""));
    const progress = el("progress");
    progress.max = item.amount;
    progress.value = Math.min(saved, item.amount);
    progress.setAttribute("aria-label", item.title + ": " + Math.floor(progress.value / item.amount * 100) + "% saved");
    row.append(progress, " ", button("Add contribution", () => transaction(item)));
    return row;
  });
  section("goals", "Savings goals", goals, "No savings goals yet.");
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
  model = await cmSession.request("everyday-list");
  if (!month.value) month.value = /^\d{4}-\d{2}$/.test(query.get("month") || "") ? query.get("month") : model.today.slice(0, 7);
  showTitles.checked = model.preferences.showBillTitles;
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
month.onchange = () => { if (model) render(); };
for (const [name, step] of [["previous-month", -1], ["next-month", 1]]) byId(name).onclick = () => {
  if (!model || !month.value) return;
  const [year, number] = month.value.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, number - 1 + step, 1));
  month.value = shifted.toISOString().slice(0, 7);
  render();
};
byId("this-month").onclick = () => {
  if (!model) return;
  month.value = model.today.slice(0, 7);
  render();
};
showTitles.onchange = async () => {
  if (!model) return;
  showTitles.disabled = true;
  try {
    model.preferences = await cmSession.request("everyday-preferences", { showBillTitles: showTitles.checked });
  } catch (error) {
    showTitles.checked = model.preferences.showBillTitles;
    status.textContent = error.message;
  } finally { showTitles.disabled = false; }
};
for (const type of Object.keys(labels)) byId("actions").append(button("Add " + labels[type].toLowerCase(), () => edit(type)));
byId("actions").append(button("Export money records", () => {
  if (!model) return;
  const records = model.items.filter(item => ["bill", "goal", "spending", "payment", "contribution"].includes(item.type));
  const blob = new Blob([JSON.stringify({ currency: "USD", records }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const file = link(url, "");
  file.download = "cm-money-" + model.today + ".json";
  file.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}));

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Money is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  await refresh();
  byId("money-workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
