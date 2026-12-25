"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const query = new URLSearchParams(location.search);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dollars = cents => usd.format(cents / 100);
const count = (number, unit) => number.toLocaleString("en-US") + " " + unit + (number === 1 ? "" : "s");
const longDay = day => cmCalendar.format(day, { month: "short", day: "numeric", year: "numeric" });
const periods = { year: "This year", twelve: "The past 12 months", all: "All time" };
const chosenKey = "cm-cars.chosen";
const pageSize = 20;
// Common intervals to start from. Fixed ones come around on the same date however early they're done.
const presets = [
  { title: "Oil change", every: 5000, months: 6 },
  { title: "Tire rotation", every: 6000, months: 6 },
  { title: "Engine air filter", every: 15000, months: 12 },
  { title: "Brake check", every: 12000, months: 12 },
  { title: "Registration", every: 0, months: 12, fixed: true },
  { title: "Insurance", every: 0, months: 6, fixed: true },
  { title: "Inspection", every: 0, months: 12, fixed: true }
];
let model, submit, remove, warned = "", saving = false;
let chosen = query.get("car");
let requested = query.get("reminder");
let period, filter = "all", shown = pageSize;
try { chosen ||= localStorage.getItem(chosenKey); } catch { /* The first car opens instead. */ }

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, primary) {
  const control = el("button", text, primary ? "primary" : "");
  control.type = "button";
  control.onclick = handler;
  return control;
}

function link(href, text) {
  const anchor = el("a", text);
  anchor.href = href;
  return anchor;
}

function field(name, text, type, value = "", attributes = {}, wide = false) {
  const label = el("label", text, wide ? "wide" : "");
  const control = el(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") control.type = type;
  Object.assign(control, { name, value }, attributes);
  label.append(control);
  fields.append(label);
  return control;
}

function options(choices, value) {
  const control = el("select");
  for (const [key, title] of Object.entries(choices)) control.add(new Option(title, key));
  control.value = value;
  return control;
}

function select(name, text, choices, value) {
  const label = el("label", text, "wide");
  const control = options(choices, value);
  control.name = name;
  label.append(control);
  fields.append(label);
  return control;
}

function check(name, text, checked, value = "on") {
  const label = el("label", undefined, "cars-check wide");
  const control = el("input");
  Object.assign(control, { type: "checkbox", name, value, checked });
  label.append(control, text);
  return label;
}

const milesField = (name, text, value, attributes) => field(name, text, "number", value,
  { min: "0", max: "2000000", step: "1", inputMode: "numeric", ...attributes });
const whole = value => value ? Number(value) : 0;
const currentCar = () => model.cars.find(car => car.id === chosen) || model.cars[0];

// Moves the decimal point without rounding errors: "12.345" becomes 12345 with three places.
function scaled(value, places, message) {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(value.trim());
  if (!match || !(match[1] || match[2]) || (match[2] || "").length > places) throw new Error(message);
  return Number(match[1] || 0) * 10 ** places + Number((match[2] || "").padEnd(places, "0"));
}

function show(title, inputs, handler, onRemove) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  fields.replaceChildren();
  warned = "";
  inputs();
  submit = handler;
  remove = onRemove;
  byId("remove").hidden = !onRemove;
  editor.showModal();
  fields.querySelector("input, select")?.focus();
}

function editCar(car) {
  const id = car?.id || crypto.randomUUID();
  show(car ? "Edit car" : "Add a car", () => {
    field("title", "Name", "text", car?.title, { required: true, maxLength: 60, placeholder: "Honda Civic" }, true);
    field("year", "Year (optional)", "number", car?.year || "", { min: "1900", max: "2100" });
    field("plate", "License plate (optional)", "text", car?.plate, { maxLength: 20 });
    milesField("miles", "Mileage today", car?.miles, { required: true }).parentNode.className = "wide";
    field("notes", "Notes (optional)", "textarea", car?.notes, { maxLength: 600, rows: 3, placeholder: "Tire size, oil type, VIN" }, true);
  }, async data => {
    const saved = await cmSession.request("cars-save", { id, revision: car?.revision, title: data.get("title"), plate: data.get("plate"),
      notes: data.get("notes"), year: whole(data.get("year")), miles: Number(data.get("miles")) });
    chosen = id;
    return saved;
  }, car && {
    question: "Delete " + car.title + ", its reminders and its whole log? Costs already in Money stay there.",
    run: () => cmSession.request("cars-delete", { id })
  });
}

function addMonths(day, months) {
  const start = cmCalendar.date(day.slice(0, 7) + "-01");
  start.setUTCMonth(start.getUTCMonth() + months + 1, 0);
  return cmCalendar.iso(start).slice(0, 8) + String(Math.min(Number(day.slice(8)), start.getUTCDate())).padStart(2, "0");
}

function editReminder(car, reminder) {
  const id = reminder?.id || crypto.randomUUID();
  show(reminder ? "Edit reminder" : "Add a reminder", () => {
    const starts = reminder ? null : select("preset", "Start from", { "": "Something else",
      ...Object.fromEntries(presets.map((preset, index) => [index, preset.title])) }, "");
    const title = field("title", "What is it?", "text", reminder?.title, { required: true, maxLength: 60 }, true);
    const every = milesField("every", "Repeats every (miles)", reminder?.every || "", { max: "500000" });
    const months = field("months", "Repeats every (months)", "number", reminder?.months || "", { min: "0", max: "240" });
    const at = milesField("at", "Next due at (miles)", reminder?.at || "");
    const day = field("day", "Next due on", "date", reminder?.day);
    fields.append(check("fixed", "Keep the same due date, even when it's done early or late", reminder?.fixed));
    fields.append(el("p", "Whichever comes first counts. Your owner's manual has the right intervals for your car.", "wide"));
    // A new interval suggests when it's due next, until that is filled in by hand.
    const suggest = () => {
      if (!at.dataset.typed && !reminder) at.value = whole(every.value) ? car.miles + whole(every.value) : "";
      if (!day.dataset.typed && !reminder) day.value = whole(months.value) ? addMonths(model.today, whole(months.value)) : "";
    };
    for (const control of [at, day]) control.oninput = () => { control.dataset.typed = "true"; };
    every.oninput = months.oninput = suggest;
    if (starts) starts.onchange = () => {
      const preset = presets[starts.value];
      if (starts.value === "") return;
      title.value = preset.title;
      every.value = preset.every || "";
      months.value = preset.months || "";
      form.elements.fixed.checked = preset.fixed === true;
      suggest();
    };
  }, data => cmSession.request("cars-reminder-save", { carId: car.id, id, title: data.get("title"),
    every: whole(data.get("every")), months: whole(data.get("months")), at: whole(data.get("at")),
    day: data.get("day"), fixed: data.has("fixed") }),
  reminder && {
    question: "Delete this reminder? Your log stays as it is.",
    run: () => cmSession.request("cars-reminder-delete", { carId: car.id, id })
  });
}

// Catches most typing mistakes, because one wrong mileage throws off every estimate.
function mileageWarning(car, entry) {
  const others = car.log.filter(item => item.id !== entry.id);
  const before = others.find(item => item.day < entry.day);
  const after = others.findLast(item => item.day > entry.day);
  if (before && entry.miles < before.miles) return "That is fewer miles than on " + longDay(before.day) + " (" + before.miles.toLocaleString("en-US") + ").";
  if (after && entry.miles > after.miles) return "That is more miles than on " + longDay(after.day) + " (" + after.miles.toLocaleString("en-US") + ").";
  if (entry.miles > car.miles + 5000) return "That is " + (entry.miles - car.miles).toLocaleString("en-US") + " miles more than your last mileage.";
  return "";
}

function editEntry(car, kind, entry, reminder) {
  const id = entry?.id || crypto.randomUUID();
  const gas = kind === "gas";
  show((entry ? "Edit " : "Log ") + kind, () => {
    if (!gas) field("title", "What was done?", "text", entry?.title ?? reminder?.title, { required: true, maxLength: 60 }, true);
    field("day", "Date", "date", entry?.day ?? model.today, { required: true, max: model.today });
    milesField("miles", "Mileage", entry?.miles, { required: true, placeholder: "Last was " + car.miles.toLocaleString("en-US") });
    if (gas) field("gallons", "Gallons", "text", entry ? String(entry.gallons / 1000) : "", { required: true, inputMode: "decimal" });
    field("cost", gas ? "Total cost (USD)" : "Cost (USD, optional)", "text", entry?.cents ? (entry.cents / 100).toFixed(2) : "",
      { required: gas, inputMode: "decimal" });
    if (gas) select("fill", "Tank", { full: "Filled it up", part: "Only filled part of it", missed: "Filled it up, but didn't log the time before" },
      entry?.fill || "full");
    field("place", gas ? "Station (optional)" : "Shop (optional)", "text", entry?.place, { maxLength: 60 }, true);
    field("notes", "Notes (optional)", "text", entry?.notes, { maxLength: 200 }, true);
    if (!gas && car.reminders.length) {
      const group = el("fieldset", undefined, "wide");
      group.append(el("legend", "Reminders this takes care of"),
        ...car.reminders.map(item => check("done", item.title, entry ? entry.done?.includes(item.id) : item.id === reminder?.id, item.id)));
      fields.append(group);
    }
    if (model.money) fields.append(check("money", "Add the cost to Money", entry ? entry.money : cmLayout.setting("money") === "on"));
  }, async data => {
    const cost = data.get("cost").replace(/[$,\s]/g, "");
    const value = { carId: car.id, id, kind, day: data.get("day"), miles: Number(data.get("miles")),
      cents: cost ? scaled(cost, 2, "Enter a cost with up to two decimal places.") : 0,
      place: data.get("place"), notes: data.get("notes"), money: data.has("money"),
      ...(gas ? { gallons: scaled(data.get("gallons"), 3, "Enter gallons with up to three decimal places."), fill: data.get("fill") }
        : { title: data.get("title"), done: data.getAll("done") }) };
    const warning = mileageWarning(car, value);
    if (warning && warning !== warned) {
      warned = warning;
      throw new Error(warning + " Fix it, or save again if it's right.");
    }
    const saved = await cmSession.request("cars-log-save", value);
    // New work that took care of a reminder.
    if (!entry && value.done?.length) window.cmConfetti?.rain();
    return saved;
  }, entry && {
    question: "Delete this entry?" + (entry.money && model.money ? " Its cost is deleted from Money too." : "") +
      (entry.done ? " Its reminders keep their current due dates." : ""),
    run: () => cmSession.request("cars-log-delete", { carId: car.id, id })
  });
}

// Miles per gallon needs two full tanks: the miles between them over the gas added since the first.
function mileageByEntry(log) {
  const result = new Map();
  let start = null, gallons = 0;
  for (const entry of log.filter(item => item.gallons).reverse()) {
    gallons += entry.gallons / 1000;
    if (entry.fill === "part") continue;
    if (entry.fill !== "missed" && start !== null && entry.miles > start) result.set(entry.id, { miles: entry.miles - start, gallons });
    start = entry.miles;
    gallons = 0;
  }
  return result;
}

function card(block, title, control) {
  const section = el("section", undefined, "card");
  section.dataset.block = block;
  const top = el("div", undefined, "cars-top");
  top.append(el("h2", title), control);
  section.append(top);
  byId("blocks").append(section);
  return section;
}

function dueText(reminder) {
  const parts = [];
  if (reminder.left !== null && !(reminder.left > 0 && reminder.day && reminder.day < model.today)) parts.push(reminder.left < 0 ? count(-reminder.left, "mile") + " overdue"
    : reminder.left === 0 ? "due now" : "in " + count(reminder.left, "mile"));
  // Once one of the two has passed, the other no longer matters.
  if (reminder.day && !(reminder.left < 0 && reminder.day >= model.today)) parts.push((reminder.day < model.today ? "was due " : "by ") + longDay(reminder.day));
  const text = parts.join(" or ") + (reminder.estimated && !reminder.overdue ? " · about " + longDay(reminder.due) : "");
  return text[0].toUpperCase() + text.slice(1);
}

function renderReminders(car) {
  const section = card("reminders", "Coming up", button("Add reminder", () => editReminder(car)));
  const list = el("ul");
  for (const reminder of car.reminders) {
    const row = el("li", undefined, reminder.overdue ? "overdue" : reminder.soon ? "soon" : "");
    row.id = "reminder-" + reminder.id;
    const repeats = [reminder.every && count(reminder.every, "mile"), reminder.months && count(reminder.months, "month")].filter(Boolean);
    const text = el("div");
    text.append(el("strong", reminder.title), el("p", dueText(reminder), "cars-due"),
      el("p", (repeats.length ? "Every " + repeats.join(" or ") : "One time") + (reminder.last ? " · Last done " + longDay(reminder.last) : "")));
    const actions = el("div", undefined, "cars-actions");
    const done = button("Done", () => editEntry(car, "service", undefined, reminder));
    done.setAttribute("aria-label", "Log " + reminder.title + " as done");
    const edit = button("Edit", () => editReminder(car, reminder));
    edit.setAttribute("aria-label", "Edit " + reminder.title);
    actions.append(done, edit);
    row.append(text, actions);
    list.append(row);
  }
  if (!car.reminders.length) list.append(el("li", "No reminders yet. Add your oil change, registration or insurance."));
  section.append(list);
}

function renderCosts(car) {
  const picker = options(periods, period);
  picker.setAttribute("aria-label", "Costs cover");
  picker.onchange = () => { period = picker.value; render(); };
  const section = card("costs", "Costs and mileage", picker);
  const from = period === "year" ? model.today.slice(0, 4) + "-01-01" : period === "twelve" ? cmCalendar.shift(model.today, -365) : "";
  const log = car.log.filter(entry => entry.day >= from);
  const sum = (entries, key) => entries.reduce((total, entry) => total + entry[key], 0);
  const gas = log.filter(entry => entry.gallons);
  const total = sum(log, "cents");
  // Miles driven start at the last mileage known before this period.
  const earlier = car.log.find(entry => entry.day < from);
  const start = earlier ? earlier.miles : car.startDay < from ? car.startMiles : Math.min(car.startMiles, ...log.map(entry => entry.miles));
  const driven = car.miles - start;
  const tanks = [...mileageByEntry(car.log)].filter(([id]) => log.some(entry => entry.id === id)).map(([, tank]) => tank);
  const facts = { "Total cost": dollars(total), Gas: dollars(sum(gas, "cents")), "Service and other": dollars(total - sum(gas, "cents")),
    "Miles driven": driven.toLocaleString("en-US"),
    "Average MPG": tanks.length ? (sum(tanks, "miles") / sum(tanks, "gallons")).toFixed(1) : "–",
    "Cost per mile": driven >= 100 ? dollars(total / driven) : "–" };
  const list = el("dl", undefined, "cars-costs");
  for (const [name, value] of Object.entries(facts)) {
    const item = el("div");
    item.append(el("dt", name), el("dd", value));
    list.append(item);
  }
  section.append(list);
  if (!tanks.length) section.append(el("p", "MPG shows after you log two full tanks."));
}

function renderLog(car) {
  const picker = options({ all: "Everything", gas: "Gas", service: "Service" }, filter);
  picker.setAttribute("aria-label", "Show in the log");
  picker.onchange = () => { filter = picker.value; shown = pageSize; render(); };
  const controls = el("div", undefined, "cars-actions");
  controls.append(picker, button("Export", () => exportLog(car)));
  const section = card("log", "Gas and service log", controls);
  const tanks = mileageByEntry(car.log);
  const entries = car.log.filter(entry => filter === "all" || (filter === "gas") === Boolean(entry.gallons));
  const list = el("ul");
  for (const entry of entries.slice(0, shown)) {
    const tank = tanks.get(entry.id);
    const row = el("li");
    const text = el("div");
    text.append(el("strong", entry.title || "Gas"), el("p", [longDay(entry.day), entry.miles.toLocaleString("en-US") + " mi",
      entry.cents && dollars(entry.cents), entry.gallons && (entry.gallons / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 }) + " gal",
      tank && (tank.miles / tank.gallons).toFixed(1) + " mpg", entry.place].filter(Boolean).join(" · ")));
    if (entry.notes) text.append(el("p", entry.notes));
    const actions = el("div", undefined, "cars-actions");
    if (entry.money && model.money) actions.append(link("https://money.charlesmaus.com/?" +
      new URLSearchParams({ item: entry.id, month: entry.day.slice(0, 7) }), "In Money"));
    const edit = button("Edit", () => editEntry(car, entry.gallons ? "gas" : "service", entry));
    edit.setAttribute("aria-label", "Edit " + (entry.title || "gas") + " on " + longDay(entry.day));
    actions.append(edit);
    row.append(text, actions);
    list.append(row);
  }
  if (!entries.length) list.append(el("li", car.log.length ? "Nothing of this kind yet." : "Nothing logged yet."));
  section.append(list);
  if (entries.length > shown) {
    const more = button("Show more", () => { shown += pageSize; render(); });
    more.className = "cars-more";
    section.append(more);
  }
}

function exportLog(car) {
  const tanks = mileageByEntry(car.log);
  // Spreadsheets run text that starts like a formula, so that text gets a quote in front.
  const cell = value => '"' + String(value ?? "").replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""') + '"';
  const rows = [["Date", "Type", "Description", "Mileage", "Cost (USD)", "Gallons", "MPG", "Place", "Notes"],
    ...car.log.map(entry => {
      const tank = tanks.get(entry.id);
      return [entry.day, entry.gallons ? "Gas" : "Service", entry.title, entry.miles, (entry.cents / 100).toFixed(2),
        entry.gallons ? entry.gallons / 1000 : "", tank ? (tank.miles / tank.gallons).toFixed(1) : "", entry.place, entry.notes];
    })];
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  const file = link(url, "");
  file.download = car.title.replace(/[^\w-]+/g, "-") + "-log-" + model.today + ".csv";
  file.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function render() {
  const car = currentCar();
  byId("blocks").replaceChildren();
  byId("picker").replaceChildren(...model.cars.map(item => {
    const choice = button(item.title, () => {
      chosen = item.id;
      shown = pageSize;
      try { localStorage.setItem(chosenKey, chosen); } catch { /* It stays chosen until the page closes. */ }
      render();
    });
    choice.setAttribute("aria-pressed", String(item === car));
    return choice;
  }), button(model.cars.length ? "Add car" : "Add your first car", () => editCar(), !model.cars.length));
  byId("car").hidden = !car;
  if (!car) return;
  const text = el("div");
  const title = el("h2", car.title);
  title.id = "car-title";
  text.append(title, el("p", [car.year, car.plate, count(car.miles, "mile"),
    car.rate && "about " + count(Math.round(car.rate / 100) * 100, "mile") + " a year"].filter(Boolean).join(" · ")));
  if (car.notes) text.append(el("p", car.notes));
  const actions = el("div", undefined, "cars-actions");
  actions.append(button("Log gas", () => editEntry(car, "gas"), true), button("Log service", () => editEntry(car, "service")),
    button("Edit car", () => editCar(car)));
  byId("car").replaceChildren(text, actions);
  renderReminders(car);
  renderCosts(car);
  renderLog(car);
  window.cmLayout?.arrange();
  const target = requested && byId("reminder-" + requested);
  requested = null;
  if (target) {
    target.classList.add("highlight");
    target.scrollIntoView({ block: "center" });
  }
}

async function run(task) {
  if (saving) return;
  saving = true;
  const buttons = form.querySelectorAll("button");
  for (const control of buttons) control.disabled = true;
  const feedback = byId("editor-status");
  feedback.textContent = "Saving…";
  try {
    model = await task();
    render();
    editor.close();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    saving = false;
    for (const control of buttons) control.disabled = false;
  }
}

form.onsubmit = event => {
  event.preventDefault();
  const data = new FormData(form);
  run(async () => submit(data));
};
byId("remove").onclick = () => { if (remove && window.confirm(remove.question)) run(remove.run); };
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").onclick = () => { if (!saving) editor.close(); };
cmLayout.follow("period", value => { period = value; if (model) render(); });

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Car care is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  model = await cmSession.request("cars-list");
  render();
  byId("workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
