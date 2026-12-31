"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const feedback = byId("feedback");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const search = byId("search");
const pageSize = 20;
const names = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const sameName = (a, b) => names.compare(a.trim(), b.trim()) === 0;
let model, inventory = [], stock = [], submit, remove, saving = false;
let shown = { things: pageSize, returned: pageSize };
let requested = new URLSearchParams(location.search).get("loan");

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, label) {
  const control = el("button", text);
  control.type = "button";
  control.onclick = handler;
  if (label) control.setAttribute("aria-label", label);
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

function suggest(control, values) {
  const list = el("datalist");
  list.id = control.name + "-suggestions";
  list.append(...values.map(value => new Option("", value)));
  control.setAttribute("list", list.id);
  fields.append(list);
}

const countField = (text, value, attributes) => field("count", text, "number", value,
  { required: true, min: "1", max: "1000", step: "1", inputMode: "numeric", ...attributes });
const unique = values => values.filter((value, index) => values.findIndex(other => sameName(other, value)) === index);
const lentOut = item => item.loans.filter(loan => !loan.returned);
const here = item => item.count - lentOut(item).reduce((sum, loan) => sum + loan.count, 0);
const times = (title, count) => title + (count > 1 ? " × " + count : "");
const daysUntil = day => Math.round((cmCalendar.date(day) - cmCalendar.date(model.today)) / 86400000);
const longDay = day => cmCalendar.format(day, { month: "short", day: "numeric",
  ...(day.slice(0, 4) !== model.today.slice(0, 4) && { year: "numeric" }) });
// Every loan with the thing it belongs to, newest first.
const allLoans = () => model.items.flatMap(item => item.loans.map(loan => ({ item, loan })))
  .sort((a, b) => b.loan.day.localeCompare(a.loan.day));

function dueText(loan) {
  if (!loan.due) return "No due date";
  const days = daysUntil(loan.due);
  if (days < 0) return (days === -1 ? "1 day" : -days + " days") + " late · was due " + longDay(loan.due);
  return days === 0 ? "Due back today" : days === 1 ? "Due back tomorrow" : "Due back " + longDay(loan.due) + " · in " + days + " days";
}

function show(title, inputs, handler, { save = "Save", onRemove } = {}) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  form.querySelector(".primary").textContent = save;
  fields.replaceChildren();
  inputs();
  submit = handler;
  remove = onRemove;
  byId("remove").hidden = !onRemove;
  editor.showModal();
  fields.querySelector("input:not([readonly])")?.focus();
}

const saveLoan = (item, loan, changes) => cmSession.request("checkout-loan-save", { ...loan, itemId: item.id, revision: item.revision, ...changes });

// Something in Home Inventory. Lending it takes it out of the slot it is in.
const inStock = title => stock.find(item => sameName(item.title, title));

// Lends something, or edits a loan. Without an item, any name can be typed, and a new one joins the list.
function editLoan(item, loan) {
  const id = loan?.id || crypto.randomUUID();
  const newItem = crypto.randomUUID();
  const loans = allLoans();
  const find = title => model.items.find(other => sameName(other.title, title));
  show(loan ? "Edit loan" : "Lend something", () => {
    const title = field("title", "What is it?", "text", item?.title, { required: true, maxLength: 80, readOnly: Boolean(item), autocomplete: "off" }, true);
    if (!item) suggest(title, unique([...model.items.filter(other => here(other) > 0 && !stock.some(one => one.kept && one.id === other.id)).map(other => other.title),
      ...inventory.filter(name => name.length <= 80 && !find(name) && !inStock(name)?.kept)]));
    const who = field("who", "Who has it?", "text", loan?.who, { required: true, maxLength: 80, autocomplete: "off" }, true);
    suggest(who, unique([...model.people.filter(person => !person.off).map(person => person.name), ...loans.map(entry => entry.loan.who)]));
    const contact = field("contact", "Their phone or email (optional)", "text", loan?.contact, { maxLength: 120, autocomplete: "off" }, true);
    // Someone who borrowed before keeps the same phone or email, unless another one is typed.
    who.onchange = () => {
      const known = loans.find(entry => entry.loan.contact && sameName(entry.loan.who, who.value));
      if (known && !contact.value) contact.value = known.loan.contact;
    };
    const count = countField("How many", loan?.count || 1);
    count.parentNode.className = "wide";
    // Only for a new loan of something in Home Inventory that is in more than one place.
    const from = el("select");
    from.name = "from";
    const fromField = el("label", "Taken from", "wide");
    fromField.append(from);
    fields.append(fromField);
    const linkedPlaces = () => {
      if (loan) return [];
      const target = item || find(title.value);
      if (target && !target.linked) return [];
      return (target ? stock.find(other => other.id === target.id) : inStock(title.value))?.places || [];
    };
    const showPlaces = () => {
      const places = linkedPlaces(), chosen = from.value;
      from.replaceChildren(...places.map(place => new Option(place.name + " (" + place.count + ")", place.id)));
      if (places.some(place => place.id === chosen)) from.value = chosen;
      else if (places.length) from.value = places.reduce((most, place) => place.count > most.count ? place : most).id;
      fromField.hidden = places.length < 2;
      from.disabled = !places.length;
    };
    from.onchange = () => available();
    const day = field("day", "Lent on", "date", loan?.day ?? model.today, { required: true, max: model.today });
    const length = cmLayout.setting("days");
    field("due", "Due back (optional)", "date", loan ? loan.due : length === "none" ? "" : cmCalendar.shift(model.today, Number(length)));
    if (loan?.returned) field("returned", "Returned on (clear if it isn’t back)", "date", loan.returned, { max: model.today });
    field("notes", "Notes (optional)", "text", loan?.notes, { maxLength: 300, placeholder: "Condition, parts that go with it" }, true);
    const left = el("p", "", "wide");
    left.setAttribute("role", "status");
    fields.append(left);
    const available = () => {
      const target = item || find(title.value), place = linkedPlaces().find(other => other.id === from.value);
      if (!loan && (target ? stock.find(other => other.id === target.id) : inStock(title.value))?.kept) {
        left.textContent = "This can’t be checked out. You can change that in Home Inventory, under Checkout rules.";
        return;
      }
      if (place) {
        count.max = String(Math.min(1000, place.count));
        left.textContent = place.count + (place.count === 1 ? " is" : " are") + " in " + place.name + ". Home Inventory changes too.";
        return;
      }
      if (!target || loan?.returned) { left.textContent = ""; count.max = "1000"; return; }
      const free = here(target) + (loan ? loan.count : 0);
      count.max = String(Math.max(free, 1));
      left.textContent = free < 1 ? target.title + " is already lent out." : target.count > 1 ? free + " of " + target.count + " can be lent." : "";
    };
    title.oninput = () => { showPlaces(); available(); };
    title.oninput();
  }, data => {
    const target = item || find(data.get("title"));
    return cmSession.request("checkout-loan-save", { itemId: target?.id || inStock(data.get("title"))?.id || newItem, from: data.get("from") ?? undefined, revision: target?.revision, title: data.get("title"), id,
      who: data.get("who"), contact: data.get("contact"), count: Number(data.get("count")), day: data.get("day"), due: data.get("due"),
      returned: data.get("returned") || "", notes: data.get("notes") });
  }, { save: loan ? "Save" : "Lend it", onRemove: loan && {
    question: "Delete this loan? " + (loan.returned ? "It disappears from Returned." : "Use Returned instead if " + item.title + " came back."),
    run: () => cmSession.request("checkout-loan-delete", { itemId: item.id, revision: item.revision, id })
  } });
}

function editItem(item) {
  const id = item?.id || crypto.randomUUID();
  show(item ? "Edit thing" : "Add a thing", () => {
    const title = field("title", "Name", "text", item?.title, { required: true, maxLength: 80, autocomplete: "off", readOnly: Boolean(item?.linked) }, true);
    if (!item) suggest(title, unique(inventory.filter(name => name.length <= 80 && !model.items.some(other => sameName(other.title, name)))));
    if (item?.linked) {
      const about = el("p", "The name and how many you have come from ", "wide");
      about.append(link("https://inventory.charlesmaus.com/", "Home Inventory"), ".");
      fields.append(about);
    } else countField("How many do you have?", item?.count || 1).parentNode.className = "wide";
    field("notes", "Notes (optional)", "textarea", item?.notes, { maxLength: 600, rows: 3 }, true);
  }, async data => {
    const title = data.get("title");
    if (model.items.some(other => other.id !== id && sameName(other.title, title))) throw new Error("You already have something with this name.");
    return cmSession.request("checkout-save", { id, revision: item?.revision, title, count: item?.linked ? item.count : Number(data.get("count")), notes: data.get("notes") });
  }, { onRemove: item && {
    question: "Delete " + item.title + " and its history?" + (lentOut(item).length ? " It’s lent out right now." + (item.linked ? " It goes back to its slot in Home Inventory." : "") : item.linked ? " It stays in Home Inventory." : ""),
    run: () => cmSession.request("checkout-delete", { id, revision: item.revision })
  } });
}

// Someone who can use the inventory station on the Kiosk iPad.
function editPerson(person) {
  const id = person?.id || crypto.randomUUID();
  const free = () => {
    const taken = new Set(model.people.map(other => Number(other.number)));
    let number = 101;
    while (taken.has(number)) number++;
    return String(number);
  };
  show(person ? "Edit person" : "Add a person", () => {
    field("name", "Name", "text", person?.name, { required: true, maxLength: 80, autocomplete: "off" }, true);
    const digits = { inputMode: "numeric", autocomplete: "off" };
    field("number", "User number", "text", person?.number || free(), { ...digits, required: true, maxLength: 10, pattern: "[0-9]{1,10}", title: "1 to 10 digits" });
    field("pin", person ? "New PIN (empty keeps the old one)" : "PIN, 4 to 8 digits", "text", "", { ...digits, required: !person, maxLength: 8, pattern: "[0-9]{4,8}", title: "4 to 8 digits" });
    const access = el("select"), accessField = el("label", "On the iPad they can", "wide");
    access.name = "access";
    access.append(new Option("See their own things only", "view"), new Option("Check out and check in only", "limited"), new Option("Check out, check in, and use Inventory Control", "control"));
    // The first person is probably the owner.
    access.value = person?.view ? "view" : (person ? person.limited : model.people.length) ? "limited" : "control";
    accessField.append(access);
    fields.append(accessField, el("p", "Someone who only sees their own things needs a person with Inventory Control to check anything out or in. Inventory Control is everything in Home Inventory: adding, moving and removing items, editing and deleting them, and changing rooms, shelves and slots. It also lets them add, change and delete people on the iPad, and choose who has Inventory Control.", "wide"));
    if (person) {
      const label = el("label", undefined, "wide checkout-check"), box = el("input");
      Object.assign(box, { type: "checkbox", name: "on", checked: !person.off });
      label.append(box, "Can use the station");
      fields.append(label);
    }
    fields.append(el("p", "Write the PIN down now. It can be changed later, but not shown again.", "wide"));
  }, data => cmSession.request("checkout-person-save", { id, name: data.get("name"), number: data.get("number"), pin: data.get("pin"), off: Boolean(person) && !data.has("on"), limited: data.get("access") !== "control", view: data.get("access") === "view" }),
  { onRemove: person && {
    question: "Delete " + person.name + "? What they have checked out stays under Out now.",
    run: () => cmSession.request("checkout-person-delete", { id })
  } });
}

function giveBack(item, loan) {
  const returned = loan.day > model.today ? loan.day : model.today;
  const celebrate = result => { window.cmConfetti?.rain(); return result; };
  if (loan.count === 1) {
    act(async () => celebrate(await saveLoan(item, loan, { returned })), item.title + " is back.", () => {
      const now = model.items.find(other => other.id === item.id);
      act(() => saveLoan(now, loan, { returned: "" }), item.title + " is lent out again.");
    });
    return;
  }
  const partId = crypto.randomUUID();
  show("What came back?", () => {
    countField("How many of the " + loan.count + " came back?", loan.count, { max: String(loan.count) }).parentNode.className = "wide";
  }, async data => {
    const count = Number(data.get("count"));
    if (count === loan.count) return celebrate(await saveLoan(item, loan, { returned }));
    // The rest stay lent out, and what came back gets its own line under Returned.
    const { items } = await saveLoan(item, loan, { count: loan.count - count });
    return celebrate(await saveLoan(items.find(other => other.id === item.id), loan, { id: partId, count, returned }));
  });
}

// Opens a text or an email that's ready to send, or copies the words when neither is known.
async function remind(item, loan) {
  const late = loan.due && loan.due < model.today;
  const words = "Hi " + loan.who + ", a reminder that you have my " + times(item.title, loan.count) + "." +
    (loan.due ? late ? " It was due back " + longDay(loan.due) + "." : " It’s due back " + longDay(loan.due) + "." : "") + " When can you bring it back? Thanks!";
  const contact = loan.contact || "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
    location.href = "mailto:" + encodeURIComponent(contact).replaceAll("%40", "@") + "?subject=" + encodeURIComponent("Returning my " + item.title) + "&body=" + encodeURIComponent(words);
    return;
  }
  const phone = contact.replace(/[\s().-]/g, "");
  if (cmLayout.phone.matches && /^\+?\d{7,15}$/.test(phone)) {
    location.href = "sms:" + phone + "?&body=" + encodeURIComponent(words);
    return;
  }
  try {
    await navigator.clipboard.writeText(words);
    feedback.textContent = "Reminder copied. Paste it into a message to " + loan.who + (contact ? " (" + contact + ")." : ".");
  } catch {
    feedback.textContent = "Send " + loan.who + " this: " + words;
  }
}

function card(block, title, control) {
  const section = el("section", undefined, "card");
  section.dataset.block = block;
  const top = el("div", undefined, "checkout-top");
  top.append(el("h2", title), ...(control ? [control] : []));
  section.append(top);
  byId("blocks").append(section);
  return section;
}

function row(title, lines, controls) {
  const node = el("li");
  const text = el("div");
  text.append(el("strong", title), ...lines.filter(Boolean));
  const actions = el("div", undefined, "checkout-actions");
  actions.append(...controls);
  node.append(text, actions);
  return node;
}

function list(section, rows, empty, more) {
  const node = el("ul");
  const visible = more ? rows.slice(0, shown[more]) : rows;
  node.append(...(visible.length ? visible.map(make => make()) : [el("li", empty)]));
  section.append(node);
  if (rows.length > visible.length) {
    const control = button("Show more", () => { shown[more] += pageSize; render(); });
    control.className = "checkout-more";
    section.append(control);
  }
}

function render() {
  const query = search.value.trim().toLowerCase();
  const matches = (...texts) => texts.some(text => (text || "").toLowerCase().includes(query));
  const loans = allLoans().filter(({ item, loan }) => matches(item.title, loan.who, loan.notes));
  const byDue = (a, b) => (a.loan.due || "9999").localeCompare(b.loan.due || "9999");
  const numbers = new Map(model.people.map(person => [person.id, person.number]));
  const whoLine = loan => loan.who + (numbers.has(loan.person) ? " (" + numbers.get(loan.person) + ")" : "");
  const out = loans.filter(({ loan }) => !loan.returned)
    .sort((a, b) => (cmLayout.setting("order") === "who" ? names.compare(a.loan.who, b.loan.who) : 0) || byDue(a, b));
  const back = loans.filter(({ loan }) => loan.returned).sort((a, b) => b.loan.returned.localeCompare(a.loan.returned));
  const things = model.items.filter(item => matches(item.title, item.notes)).sort((a, b) => names.compare(a.title, b.title));
  byId("search-field").hidden = !model.items.length;
  byId("blocks").replaceChildren();

  list(card("out", "Out now" + (out.length ? " (" + out.length + ")" : "")), out.map(({ item, loan }) => () => {
    const about = item.title + " from " + loan.who;
    const node = row(times(item.title, loan.count), [
      el("p", whoLine(loan) + " has " + (loan.count > 1 ? "them" : "it") + " · since " + longDay(loan.day) + (loan.by ? " · checked out by " + loan.by : "")),
      el("p", dueText(loan), "checkout-due"), loan.notes && el("p", loan.notes, "checkout-notes")], [
      button("Returned", () => giveBack(item, loan), "Mark " + about + " as returned"),
      button("Remind", () => remind(item, loan), "Remind " + loan.who + " about " + item.title),
      button("Edit", () => editLoan(item, loan), "Edit loan of " + item.title + " to " + loan.who)]);
    node.id = "loan-" + loan.id;
    if (loan.due) node.className = loan.due < model.today ? "overdue" : daysUntil(loan.due) <= 4 ? "soon" : "";
    return node;
  }), query ? "Nothing lent out matches your search." : "Nothing is lent out right now.");

  list(card("things", "Your things", button("Add a thing", () => editItem())), things.map(item => () => {
    const free = here(item);
    const lend = button("Lend", () => editLoan(item), "Lend " + item.title);
    lend.disabled = free < 1;
    const people = unique(lentOut(item).map(loan => loan.who));
    return row(item.title, [el("p", item.count > 1 ? free + " of " + item.count + " here" : free ? "Here" : "With " + people[0]),
      item.notes && el("p", item.notes, "checkout-notes")], [lend, button("Edit", () => editItem(item), "Edit " + item.title)]);
  }), model.items.length ? "None of your things match your search." : "Things you lend are listed here. You can also add them ahead of time.", "things");

  list(card("returned", "Returned"), back.map(({ item, loan }) => () => row(times(item.title, loan.count), [
    el("p", loan.who + " · " + longDay(loan.day) + " to " + longDay(loan.returned) + (loan.due && loan.returned > loan.due ? " · late" : "")),
    loan.notes && el("p", loan.notes, "checkout-notes")],
  [button("Edit", () => editLoan(item, loan), "Edit returned loan of " + item.title + " to " + loan.who)])),
  query ? "Nothing returned matches your search." : "Things that come back are listed here.", "returned");

  byId("people-list").replaceChildren(...model.people.map(person => row(person.name, [el("p", "User number " + person.number + (person.view ? " · sees only their own things" : person.limited ? " · check out and in only" : " · Inventory Control too") + (person.off ? " · turned off" : ""))],
    [button("Edit", () => editPerson(person), "Edit " + person.name)])));
  if (!model.people.length) byId("people-list").append(el("li", "Nobody yet. Add yourself first."));

  window.cmLayout?.arrange();
  const target = requested && byId("loan-" + requested);
  requested = null;
  if (target) {
    target.classList.add("highlight");
    target.scrollIntoView({ block: "center" });
  }
}

function update(result) {
  model = result;
  stock = result.stock;
  if (result.inventory) inventory = result.inventory;
  render();
}

// A change made without the editor, such as Returned, with an optional way to undo it.
async function act(task, done, undo) {
  if (saving) return;
  saving = true;
  byId("workspace").setAttribute("aria-busy", "true");
  feedback.textContent = "Saving…";
  try {
    update(await task());
    feedback.replaceChildren(done, ...(undo ? [" ", button("Undo", undo)] : []));
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    saving = false;
    byId("workspace").removeAttribute("aria-busy");
  }
}

async function run(task) {
  if (saving) return;
  saving = true;
  const buttons = form.querySelectorAll("button");
  for (const control of buttons) control.disabled = true;
  byId("editor-status").textContent = "Saving…";
  try {
    update(await task());
    feedback.textContent = "";
    editor.close();
  } catch (error) {
    byId("editor-status").textContent = error.message;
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
byId("lend").onclick = () => editLoan();
byId("add-person").onclick = () => editPerson();
search.oninput = () => { shown = { things: pageSize, returned: pageSize }; if (model) render(); };
cmLayout.follow("order", () => { if (model) render(); });

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Checkout is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  update(await cmSession.request("checkout-list"));
  byId("workspace").hidden = false;
  if (location.hash === "#people") byId("people").scrollIntoView();
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
