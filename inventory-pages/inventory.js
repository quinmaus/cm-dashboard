"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const filter = byId("filter");
const place = byId("place");
const LOOSE = "Not in a slot";
let model, busy = false;

// Properties are set first, then the children are added.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== undefined && child !== null && child !== false));
  return node;
}

const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });
const link = (href, text) => el("a", { href, textContent: text });
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byTitle = (a, b) => collator.compare(a.title, b.title);
const byName = (a, b) => collator.compare(a.name, b.name);
const plural = (count, word) => count.toLocaleString() + " " + word + (count === 1 ? "" : "s");

// Keep this the same as inventoryCode_ in apps-script/Inventory.js.
function readCode(value) {
  const code = value.trim();
  return /^0\d{12}$/.test(code) ? code.slice(1) : code;
}
const sameCode = (a, b) => a.toUpperCase() === b.toUpperCase();

// ---- What is where ----

const rooms = () => [...model.places.rooms].sort(byName);
const shelves = room => [...room.shelves].sort(byName);
const slots = shelf => [...shelf.slots].sort(byName);
const allSlots = () => rooms().flatMap(room => shelves(room).flatMap(shelf => slots(shelf).map(slot =>
  ({ ...slot, room, shelf, path: room.name + " › " + shelf.name + " › " + slot.name }))));
const findSlot = id => allSlots().find(slot => slot.id === id);
const findItem = id => model.items.find(item => item.id === id);
const total = item => item.loose + Object.values(item.slots).reduce((sum, count) => sum + count, 0);
const inSlot = id => model.items.filter(item => item.slots[id]).sort(byTitle);
const countIn = (item, id) => (id ? item?.slots[id] : item?.loose) || 0;

// Where an item is: { id, path, count }, and an empty id for the ones outside a slot.
function whereabouts(item) {
  const found = allSlots().filter(slot => item.slots[slot.id]).map(slot => ({ id: slot.id, path: slot.path, count: item.slots[slot.id] }));
  if (item.loose) found.push({ id: "", path: LOOSE, count: item.loose });
  return found;
}

function lookUp(code) {
  const item = model.items.find(other => other.barcodes.some(barcode => sameCode(barcode, code)));
  return item ? { item } : { slot: allSlots().find(slot => sameCode(slot.code, code)) };
}

function slotOptions(select, first = []) {
  select.replaceChildren(...first.map(([value, text]) => new Option(text, value)));
  for (const room of rooms()) for (const shelf of shelves(room)) if (shelf.slots.length) {
    select.append(el("optgroup", { label: room.name + " › " + shelf.name }, ...slots(shelf).map(slot => new Option(slot.name, slot.id))));
  }
}

function itemOptions(select, items, first) {
  select.replaceChildren(new Option(first, ""), ...[...items].sort(byTitle).map(item => new Option(item.title, item.id)));
}

const sameWord = (a, b) => a.toLowerCase() === b.toLowerCase();
const isKept = item => Boolean(model.lends && item.category?.trim()) && model.kept.some(name => sameWord(name, item.category.trim()));
// Who has some of this item, from Checkout. These aren't in the counts.
const outOf = item => model.out?.[item.id] || [];
const outText = item => {
  const count = outOf(item).reduce((sum, loan) => sum + loan.count, 0);
  return count ? count.toLocaleString() + " checked out" : "";
};

// ---- Talking to the backend ----

// The same change keeps its id when it is tried again, so a lost answer can't count things twice.
let attempt = {};
function once(value) {
  const same = JSON.stringify(value);
  if (attempt.same !== same) attempt = { same, op: crypto.randomUUID() };
  return { ...value, op: attempt.op };
}

async function send(dialog, action, value) {
  if (busy) return false;
  busy = true;
  dialog.inert = true;
  const message = dialog.querySelector(".dialog-status") || status;
  message.textContent = "Saving…";
  try {
    model = await cmSession.request("inventory-" + action, value);
    attempt = {};
    message.textContent = "";
    render();
    return true;
  } catch (error) {
    message.textContent = error.message;
    return false;
  } finally {
    dialog.inert = false;
    busy = false;
  }
}

// On phones the cursor stays out of the fields, so the keyboard doesn't cover the form or the camera button.
const touch = matchMedia("(pointer: coarse)");
function show(dialog, field) {
  const message = dialog.querySelector(".dialog-status"), heading = dialog.querySelector("h2");
  if (message) message.textContent = "";
  heading.tabIndex = -1;
  heading.autofocus = touch.matches;
  if (!dialog.open) dialog.showModal();
  if (!touch.matches) field?.focus();
}

// ---- Items ----

function renderPlaces() {
  const chosen = place.value;
  const notes = [...new Set(model.items.map(item => item.location?.trim()).filter(Boolean))].sort(collator.compare);
  const group = (label, options) => options.length ? [el("optgroup", { label }, ...options)] : [];
  place.replaceChildren(new Option("Everywhere", ""), new Option(LOOSE, "loose"),
    ...group("Rooms", rooms().map(room => new Option(room.name, "room:" + room.id))),
    ...group("Location notes", notes.map(name => new Option(name, "note:" + name))));
  place.value = [...place.options].some(option => option.value === chosen) ? chosen : "";
  byId("open-rules").hidden = !model.lends;
  byId("place-field").hidden = !rooms().length && !notes.length;
}

function isAt(item, chosen, slotsOf) {
  if (!chosen) return true;
  if (chosen === "loose") return item.loose > 0;
  if (chosen.startsWith("note:")) return item.location?.trim() === chosen.slice(5);
  return slotsOf(chosen.slice(5)).some(id => item.slots[id]);
}

// Items without a place or category go last.
function compareGroup(a, b, first) {
  const order = cmLayout.setting("order");
  if (order === "name") return 0;
  const [one, two] = [a, b].map(item => order === "location" ? first.get(item) : item.category?.trim() || "");
  return Number(!one) - Number(!two) || collator.compare(one, two);
}

function placeList(item) {
  return el("ul", { className: "inventory-where" }, ...whereabouts(item).map(({ path, count }) =>
    el("li", {}, el("span", { textContent: path }), el("strong", { textContent: count.toLocaleString() }))));
}

function renderItems() {
  const query = filter.value.trim().toLowerCase();
  const slotsOf = id => rooms().filter(room => room.id === id).flatMap(room => room.shelves.flatMap(shelf => shelf.slots.map(slot => slot.id)));
  const first = new Map(model.items.map(item => [item, whereabouts(item).find(({ id }) => id)?.path || item.location?.trim() || ""]));
  const matches = model.items.filter(item => isAt(item, place.value, slotsOf) &&
    [item.title, item.location, item.category, item.notes, ...item.barcodes, ...whereabouts(item).map(({ path }) => path)]
      .some(text => (text || "").toLowerCase().includes(query)))
    .sort((a, b) => compareGroup(a, b, first) || byTitle(a, b));
  const count = byId("count");
  count.hidden = !model.items.length;
  count.textContent = matches.length === model.items.length ? plural(model.items.length, "item")
    : "Showing " + matches.length + " of " + plural(model.items.length, "item");
  byId("item-list").replaceChildren(...matches.map(item => el("article", { className: "card" },
    el("h2", {}, button(item.title, () => openPanel("item", item.id), "inventory-link")),
    el("p", { textContent: [total(item) ? total(item).toLocaleString() + " in total" : "None left", outText(item), item.category, isKept(item) && "Can’t be checked out", item.location].filter(Boolean).join(" · ") }),
    placeList(item),
    item.notes && el("p", { textContent: item.notes }),
    el("div", { className: "inventory-actions" }, button("Add", () => openStock({ item: item.id, adding: true })),
      total(item) > 0 && button("Remove", () => openStock({ item: item.id })), button("Edit", () => openItem(item))))));
  const empty = byId("empty");
  empty.hidden = Boolean(matches.length);
  empty.textContent = model.items.length ? "No matching items." : "No inventory items yet. Scan a product to add the first one.";
}

// ---- Rooms ----

const labelOf = slot => ({ code: slot.code, name: slot.name, detail: slot.room.name + " › " + slot.shelf.name });

function renderRooms() {
  const every = allSlots();
  byId("print-slots").hidden = !every.length;
  byId("room-list").replaceChildren(...rooms().map(room => {
    const labels = every.filter(slot => slot.room.id === room.id);
    return el("section", { className: "card inventory-room" },
      el("div", { className: "inventory-line" }, el("h2", { textContent: room.name }), el("div", { className: "inventory-actions" },
        button("Add shelf", () => openPlace({ kind: "shelf", parent: room.id })),
        labels.length > 0 && button("Print labels", () => openPrint(labels.map(labelOf))),
        button("Edit room", () => openPlace({ kind: "room", id: room.id, name: room.name })))),
      ...shelves(room).map(shelf => el("section", { className: "inventory-shelf" },
        el("div", { className: "inventory-line" }, el("h3", { textContent: shelf.name }),
          button("Edit shelf", () => openPlace({ kind: "shelf", id: shelf.id, name: shelf.name, parent: room.id }))),
        shelf.slots.length ? el("div", { className: "inventory-slots" }, ...slots(shelf).map(slot => {
          const items = inSlot(slot.id);
          return el("button", { type: "button", className: items.length ? "" : "is-empty", onclick: () => openPanel("slot", slot.id) },
            el("strong", { textContent: slot.name }),
            ...items.slice(0, 3).map(item => el("span", { textContent: item.title + " × " + item.slots[slot.id].toLocaleString() })),
            items.length > 3 && el("span", { textContent: "and " + (items.length - 3) + " more" }),
            !items.length && el("span", { textContent: "Empty" }));
        })) : el("p", { textContent: "No slots yet. Choose Edit shelf to add some." }))),
      !room.shelves.length && el("p", { textContent: "No shelves yet." }));
  }));
  if (!model.places.rooms.length) {
    byId("room-list").append(el("p", { textContent: "Add a room first, such as Kitchen or Garage. Then add its shelves and choose how many slots each one has." }));
  }
}

// ---- History ----

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function describe(entry) {
  const count = entry.count?.toLocaleString();
  if (entry.kind === "add") return ["Added " + count + " × " + entry.title, "To " + entry.to];
  if (entry.kind === "remove") return ["Removed " + count + " × " + entry.title, "From " + entry.from];
  if (entry.kind === "move") return ["Moved " + count + " × " + entry.title, "From " + entry.from + " to " + entry.to];
  if (entry.kind === "out") return ["Checked out " + count + " × " + entry.title, "To " + entry.who + ", from " + entry.from];
  if (entry.kind === "in") return ["Checked in " + count + " × " + entry.title, "From " + entry.who + ", to " + entry.to];
  if (entry.kind === "change") return [entry.title, ""];
  if (!entry.item) return ["Audit: everything matched", entry.to];
  return ["Audit: " + entry.title + " was " + entry.was.toLocaleString() + ", now " + count, entry.to];
}
function historyLines(entries) {
  return entries.map(entry => {
    const [what, where] = describe(entry);
    return el("li", {}, el("strong", { textContent: what }), el("span", { textContent: where }), el("small", { textContent: when.format(new Date(entry.at)) + (entry.by ? " · by " + entry.by : "") }));
  });
}
function renderHistory() {
  byId("history-list").replaceChildren(...historyLines(model.log));
  if (!model.log.length) byId("history-list").append(el("li", { textContent: "Nothing yet. Items you add, remove, move or audit are listed here." }));
}

let view = "items";
function showView(name) {
  view = name;
  for (const tab of document.querySelectorAll("[data-view]")) {
    tab.setAttribute("aria-pressed", String(tab.dataset.view === name));
    byId("view-" + tab.dataset.view).hidden = tab.dataset.view !== name;
  }
}

function render() {
  renderPlaces();
  renderItems();
  renderRooms();
  renderHistory();
  showView(view);
  if (byId("panel").open) renderPanel();
}

// ---- One item or one slot ----

const panel = byId("panel");
let shown;
function openPanel(kind, id) {
  shown = { kind, id };
  renderPanel();
  if (shown && !panel.open) panel.showModal();
  panel.scrollTop = 0;
}

function renderPanel() {
  const content = shown?.kind === "item" ? itemPanel(findItem(shown.id)) : slotPanel(findSlot(shown?.id));
  if (content) return panel.replaceChildren(...content.filter(Boolean));
  shown = undefined;
  panel.close();
}

function itemPanel(item) {
  if (!item) return;
  const maintenance = model.maintenance.find(record => record.id === item.maintenanceId);
  const places = whereabouts(item);
  return [
    el("h2", { id: "panel-heading", textContent: item.title }),
    el("p", { className: "inventory-total" }, el("strong", { textContent: total(item).toLocaleString() }), " in total"),
    places.length ? el("ul", { className: "inventory-rows" }, ...places.map(({ id, path, count }) => el("li", {},
      el("span", {}, id ? button(path, () => openPanel("slot", id), "inventory-link") : path),
      el("strong", { textContent: count.toLocaleString() }),
      el("span", { className: "inventory-actions" },
        id ? button("Add", () => openStock({ item: item.id, to: id })) : button("Put away", () => openStock({ item: item.id, from: "loose", adding: true })),
        button("Remove", () => openStock({ item: item.id, from: id || "loose" })))))) : el("p", { textContent: "None left." }),
    outOf(item).length > 0 && el("p", {}, link("https://checkout.charlesmaus.com/", "Checked out"), ": " + outOf(item).map(({ who, count }) => who + (count > 1 ? " (" + count.toLocaleString() + ")" : "")).join(", ")),
    el("p", { textContent: [item.category, isKept(item) && "Can’t be checked out", item.location, item.barcodes.length ? "Barcode " + item.barcodes.join(", ") : "No barcode yet"].filter(Boolean).join(" · ") }),
    item.notes && el("p", { className: "inventory-notes", textContent: item.notes }),
    item.file && el("p", {}, Object.assign(link(item.file, "Receipt or manual"), { target: "_blank", rel: "noopener noreferrer" })),
    maintenance && el("p", {}, link("https://errands.charlesmaus.com/?" + new URLSearchParams({ item: maintenance.id }), "Maintenance · " + maintenance.day)),
    el("div", { className: "inventory-actions" },
      button("Add", () => openStock({ item: item.id, adding: true }), "primary"),
      button("Edit item", () => openItem(item)),
      item.barcodes.length > 0 && button("Print label", () => openPrint([{ code: item.barcodes[0], name: item.title, detail: item.category }])),
      button("Close", () => panel.close()))
  ];
}

function slotPanel(slot) {
  if (!slot) return;
  const items = inSlot(slot.id);
  const history = model.log.filter(entry => entry.from === slot.path || entry.to === slot.path).slice(0, 5);
  return [
    el("p", { className: "inventory-path", textContent: slot.room.name + " › " + slot.shelf.name }),
    el("h2", { id: "panel-heading", textContent: slot.name }),
    items.length ? el("ul", { className: "inventory-rows" }, ...items.map(item => el("li", {},
      el("span", {}, button(item.title, () => openPanel("item", item.id), "inventory-link")),
      el("strong", { textContent: item.slots[slot.id].toLocaleString() }),
      el("span", { className: "inventory-actions" },
        button("Add", () => openStock({ item: item.id, to: slot.id })),
        button("Remove", () => openStock({ item: item.id, from: slot.id })))))) : el("p", { textContent: "This slot is empty." }),
    el("div", { className: "inventory-actions" },
      button("Add to slot", () => openStock({ to: slot.id }), "primary"),
      items.length > 0 && button("Remove from slot", () => openStock({ from: slot.id })),
      button("Audit slot", () => openAudit(slot))),
    el("p", { textContent: "Barcode " + slot.code + " · " + (slot.checked
      ? "Last audited " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(slot.checked)) : "Not audited yet") }),
    history.length > 0 && el("details", {}, el("summary", { textContent: "Latest changes" }), el("ol", { className: "inventory-history" }, ...historyLines(history))),
    el("div", { className: "inventory-actions" },
      button("Print label", () => openPrint([labelOf(slot)])),
      button("Edit slot", () => openPlace({ kind: "slot", id: slot.id, name: slot.name, code: slot.code })),
      button("Close", () => panel.close()))
  ];
}

// ---- The item form ----

const editor = byId("editor");
const form = byId("edit-item");
const fields = form.elements;
let editing, codes = [];

function renderCodes() {
  byId("code-list").replaceChildren(...codes.map(code => el("li", {}, el("span", { textContent: code }),
    Object.assign(button("Remove", () => { codes = codes.filter(other => other !== code); renderCodes(); }), { ariaLabel: "Remove barcode " + code }))));
}

// Returns why a barcode can't be added, or nothing after adding it.
function addCode(value) {
  const code = readCode(value);
  if (!code) return "Scan or type a barcode first.";
  const { item, slot } = lookUp(code);
  if (item && item.id !== editing.id) return code + " already belongs to " + item.title + ".";
  if (slot) return code + " is the barcode of " + slot.path + ".";
  if (!codes.some(other => sameCode(other, code))) codes.push(code);
  renderCodes();
}

function openItem(item, { code, slot } = {}) {
  editing = item || { id: crypto.randomUUID(), revision: null };
  form.reset();
  for (const name of ["title", "location", "category", "notes", "file"]) fields[name].value = item?.[name] || "";
  codes = [...(item?.barcodes || []), ...(code ? [code] : [])];
  renderCodes();
  byId("first-stock").hidden = fields.count.disabled = fields.slot.disabled = Boolean(item);
  fields.count.value = 1;
  slotOptions(fields.slot, [["", LOOSE]]);
  fields.slot.value = slot || "";
  fields.maintenanceId.replaceChildren(new Option("No maintenance record", ""),
    ...model.maintenance.map(record => new Option(record.title + " · " + record.day, record.id)));
  if (item?.maintenanceId && !model.maintenance.some(record => record.id === item.maintenanceId)) {
    fields.maintenanceId.add(new Option("Linked record unavailable", item.maintenanceId));
  }
  fields.maintenanceId.value = item?.maintenanceId || "";
  byId("file-field").hidden = fields.file.disabled = !model.files;
  byId("maintenance-field").hidden = fields.maintenanceId.disabled = !model.home;
  byId("editor-heading").textContent = item ? "Edit item" : "Add item";
  byId("remove").hidden = !item;
  show(editor, fields.title);
}

const editorStatus = text => { editor.querySelector(".dialog-status").textContent = text || ""; };
function takeCode() {
  const problem = addCode(byId("code").value);
  editorStatus(problem);
  if (!problem) byId("code").value = "";
  return !problem;
}
byId("add-code").onclick = takeCode;
byId("code").onkeydown = event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  takeCode();
};
byId("make-code").onclick = () => {
  const letters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let code;
  do code = "I-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => letters[byte % letters.length]).join("");
  while (lookUp(code).item);
  addCode(code);
  editorStatus("After you save, open the item and choose Print label.");
};
byId("new-item").onclick = () => openItem();

// ---- What can't be checked out ----

const rules = byId("rules");
byId("open-rules").onclick = () => {
  // The same category typed with other capitals counts as one.
  const names = new Map([...model.items.map(item => item.category?.trim()).filter(Boolean), ...model.kept].map(name => [name.toLowerCase(), name]));
  byId("rules-list").replaceChildren(...[...names.values()].sort(collator.compare).map(name => {
    const count = model.items.filter(item => sameWord(item.category?.trim() || "", name)).length;
    return el("label", {}, el("input", { type: "checkbox", name: "kept", value: name, checked: model.kept.some(other => sameWord(other, name)) }), el("span", { textContent: name + " (" + plural(count, "item") + ")" }));
  }), ...(names.size ? [] : [el("p", { textContent: "None of your items has a category yet. Add one under Edit item first." })]));
  show(rules, rules.querySelector("input"));
};
byId("edit-rules").onsubmit = async event => {
  event.preventDefault();
  if (await send(rules, "kept-save", { categories: new FormData(event.target).getAll("kept") })) rules.close();
};
byId("remove").onclick = async () => {
  const count = total(editing);
  if (window.confirm("Delete " + editing.title + "?" + (count ? " It still has " + count.toLocaleString() + " in your inventory." : "") + (outText(editing) ? " And " + outText(editing) + "." : "")) &&
      await send(editor, "delete", { id: editing.id, revision: editing.revision })) editor.close();
};
form.onsubmit = async event => {
  event.preventDefault();
  if (byId("code").value.trim() && !takeCode()) return;
  const value = { id: editing.id, revision: editing.revision, barcodes: codes };
  for (const name of ["title", "location", "category", "notes", "file", "maintenanceId", "slot"]) {
    if (!fields[name].disabled) value[name] = fields[name].value;
  }
  if (!fields.count.disabled) value.count = fields.count.valueAsNumber;
  if (await send(editor, "save", value)) editor.close();
};

// ---- Adding, removing and moving ----

const stock = byId("stock");
const stockForm = byId("edit-stock");
const stockFields = stockForm.elements;
let moving;

// { item, from, to, adding }. A place that is given can't be changed in the form. "loose" means outside a slot.
function openStock(options) {
  moving = { ...options, adding: options.adding || Boolean(options.to) };
  stockForm.reset();
  stockFields.from.replaceChildren();
  stockFields.to.replaceChildren();
  const slot = findSlot(moving.adding ? moving.to : moving.from);
  byId("stock-heading").textContent = moving.adding ? slot ? "Add to " + slot.name : moving.from ? "Put away" : "Add" :
    slot ? "Remove from " + slot.name : "Remove";
  byId("save-stock").textContent = moving.adding ? moving.from ? "Put away" : "Add" : "Remove";
  itemOptions(stockFields.thing, moving.adding || !slot ? model.items : inSlot(slot.id), "Choose or scan an item");
  stockFields.thing.value = moving.item || "";
  stockFields.count.value = moving.from === "loose" && moving.adding ? findItem(moving.item).loose : 1;
  byId("to-field").firstChild.data = moving.adding ? "Put them in " : "Where do they go? ";
  renderStock();
  show(stock, moving.item ? stockFields.count : byId("stock-scan"));
}

function renderStock() {
  const item = findItem(stockFields.thing.value);
  const { from, to } = stockFields;
  const [oldFrom, oldTo] = [from.value, to.value];
  const places = item ? whereabouts(item).filter(({ id }) => (id || "loose") !== moving.to) : [];
  from.replaceChildren(...(moving.adding ? [new Option("Nowhere, they’re new", "new")] : []),
    ...places.map(({ id, path, count }) => new Option(path + " (" + count.toLocaleString() + ")", id || "loose")));
  const options = [...from.options].map(option => option.value);
  // Things that aren't in a slot yet are probably the ones being put away.
  from.value = moving.from || (options.includes(oldFrom) && oldFrom !== "" ? oldFrom : options.includes("loose") && moving.adding ? "loose" : options[0] || "");
  slotOptions(to, moving.adding ? [["loose", LOOSE]] : [["gone", "Used up or gone"], ["loose", LOOSE]]);
  const slot = moving.adding && allSlots()[0];
  to.value = moving.to || (oldTo && [...to.options].some(option => option.value === oldTo) ? oldTo : moving.adding ? slot ? slot.id : "loose" : "gone");
  byId("from-field").hidden = Boolean(moving.from) || !item || from.options.length < 2;
  byId("to-field").hidden = Boolean(moving.to);
}
stockFields.thing.onchange = () => { stockFields.from.replaceChildren(); renderStock(); };

function scanStock(code) {
  const message = stock.querySelector(".dialog-status");
  const { item, slot } = lookUp(code);
  if (slot && !moving.to && moving.adding) {
    stockFields.to.value = slot.id;
    message.textContent = "Going in " + slot.path;
    return { good: true, more: true, text: message.textContent };
  }
  if (!item || ![...stockFields.thing.options].some(option => option.value === item.id)) {
    if (!item && !slot && moving.adding) {
      stock.close();
      openUnknown(code, moving.to);
      return { good: false, more: false };
    }
    message.textContent = slot ? code + " is the barcode of " + slot.path + "." : (item?.title || code) + " isn’t in this slot.";
    return { good: false, more: true, text: message.textContent };
  }
  if (stockFields.thing.value === item.id && stockFields.count.value) stockFields.count.value = stockFields.count.valueAsNumber + 1;
  else {
    stockFields.thing.value = item.id;
    stockFields.thing.onchange();
    stockFields.count.value = 1;
  }
  message.textContent = item.title + ": " + stockFields.count.value;
  return { good: true, more: true, text: message.textContent };
}

stockForm.onsubmit = async event => {
  event.preventDefault();
  if (byId("stock-scan").value.trim()) return handScan(byId("stock-scan"));
  const value = { id: stockFields.thing.value, count: stockFields.count.valueAsNumber };
  const placeId = name => name === "loose" ? "" : name;
  if (stockFields.from.value !== "new") value.from = placeId(stockFields.from.value);
  if (stockFields.to.value !== "gone") value.to = placeId(stockFields.to.value);
  if (await send(stock, "stock", once(value))) stock.close();
};

// ---- Audits ----

const audit = byId("audit");
let auditing;
function openAudit(slot) {
  auditing = { slot, counts: new Map(inSlot(slot.id).map(item => [item.id, ""])) };
  byId("edit-audit").reset();
  byId("audit-heading").textContent = "Audit " + slot.path;
  renderAudit();
  show(audit, byId("audit-scan"));
}

function renderAudit() {
  const { slot, counts } = auditing;
  byId("audit-list").replaceChildren(...[...counts].map(([id, count]) => {
    const item = findItem(id), listed = countIn(item, slot.id);
    const input = el("input", { type: "number", inputMode: "numeric", min: 0, max: 100000, required: true, value: count, ariaLabel: item.title + ", counted" });
    input.oninput = () => counts.set(id, input.value);
    return el("li", {}, el("span", {}, el("strong", { textContent: item.title }), el("small", { textContent: listed ? "Listed: " + listed.toLocaleString() : "Not listed here" })),
      input, listed > 0 && Object.assign(button("Same", () => { input.value = listed; input.oninput(); }), { ariaLabel: item.title + " matches the list" }));
  }));
  if (!counts.size) byId("audit-list").append(el("li", { textContent: "Nothing is listed here. If the slot is empty, choose Save audit." }));
  itemOptions(byId("audit-extra"), model.items.filter(item => !counts.has(item.id)), "Choose or scan an item");
}
byId("audit-extra").onchange = event => {
  auditing.counts.set(event.target.value, "");
  renderAudit();
  byId("audit-list").lastElementChild.querySelector("input").focus();
};

function scanAudit(code) {
  const message = audit.querySelector(".dialog-status");
  const { item, slot } = lookUp(code);
  if (item) {
    const count = Number(auditing.counts.get(item.id) || 0) + 1;
    auditing.counts.set(item.id, String(count));
    renderAudit();
  }
  message.textContent = item ? item.title + ": " + auditing.counts.get(item.id) + " counted"
    : slot?.id === auditing.slot.id ? "This is the right slot." : slot ? "That is " + slot.path + "." : code + " isn’t in your inventory. Add it after the audit.";
  return { good: Boolean(item) || slot?.id === auditing.slot.id, more: true, text: message.textContent };
}

byId("edit-audit").onsubmit = async event => {
  event.preventDefault();
  if (byId("audit-scan").value.trim()) return handScan(byId("audit-scan"));
  const { slot, counts } = auditing;
  const value = { slot: slot.id, counts: Object.fromEntries([...counts].map(([id, count]) => [id, Number(count)])) };
  if (await send(audit, "audit", once(value))) audit.close();
};

// ---- The form for rooms, shelves and slots ----

const placeEditor = byId("place-editor");
const placeForm = byId("edit-place");
const placeFields = placeForm.elements;
let placing;
function openPlace(options) {
  placing = { ...options, id: options.id || crypto.randomUUID(), fresh: !options.id };
  const { kind, fresh } = placing;
  placeForm.reset();
  byId("place-heading").textContent = (fresh ? "Add " : "Edit ") + kind;
  placeFields.name.value = options.name || "";
  placeFields.name.placeholder = { room: "Kitchen", shelf: "Pantry shelf 1", slot: "Slot 1" }[kind];
  byId("room-field").hidden = kind !== "shelf" || fresh;
  placeFields.parent.replaceChildren(...rooms().map(room => new Option(room.name, room.id)));
  if (options.parent) placeFields.parent.value = options.parent;
  byId("slots-field").hidden = placeFields.slots.disabled = kind !== "shelf";
  byId("slots-field").querySelector("span").textContent = fresh ? "How many slots" : "Slots to add";
  placeFields.slots.value = fresh ? 4 : 0;
  byId("slot-code-field").hidden = kind !== "slot";
  placeFields.code.required = kind === "slot";
  placeFields.code.value = options.code || "";
  byId("remove-place").hidden = fresh;
  byId("remove-place").textContent = "Delete " + kind;
  show(placeEditor, placeFields.name);
}
byId("new-room").onclick = () => openPlace({ kind: "room" });
placeForm.onsubmit = async event => {
  event.preventDefault();
  const { kind, id } = placing;
  const value = { kind, id, name: placeFields.name.value };
  if (kind === "shelf") {
    // The ids stay the same when this is tried again, so slots can't be added twice.
    placing.slots ||= [];
    while (placing.slots.length < placeFields.slots.valueAsNumber) placing.slots.push(crypto.randomUUID());
    Object.assign(value, { parent: placeFields.parent.value, slots: placing.slots.slice(0, placeFields.slots.valueAsNumber) });
  }
  if (kind === "slot") value.code = readCode(placeFields.code.value);
  if (await send(placeEditor, "place-save", value)) placeEditor.close();
};
byId("remove-place").onclick = async () => {
  const { kind, id, name } = placing;
  const inside = allSlots().filter(slot => [slot.id, slot.shelf.id, slot.room.id].includes(id));
  const count = inside.reduce((sum, slot) => sum + inSlot(slot.id).reduce((all, item) => all + item.slots[slot.id], 0), 0);
  const parts = [kind !== "slot" && inside.length ? "Its " + plural(inside.length, "slot") + " will be deleted too." : "",
    count ? "What’s inside stays in your inventory as “" + LOOSE + "”." : ""].filter(Boolean).join(" ");
  if (window.confirm("Delete " + name + "? " + parts) && await send(placeEditor, "place-delete", { id })) placeEditor.close();
};

// ---- A barcode nobody has seen before ----

const unknown = byId("unknown");
const unknownItem = byId("edit-unknown").elements.thing;
let stranger;
function openUnknown(code, slot) {
  stranger = { code, slot };
  byId("unknown-text").textContent = code + " isn’t in your inventory yet.";
  itemOptions(unknownItem, model.items, "Choose an item");
  byId("unknown-known").hidden = !model.items.length;
  show(unknown);
}
byId("unknown-new").onclick = () => {
  unknown.close();
  openItem(null, stranger);
};
byId("edit-unknown").onsubmit = async event => {
  event.preventDefault();
  const { id, revision, title, location, category, notes, barcodes } = findItem(unknownItem.value);
  if (!await send(unknown, "save", { id, revision, title, location, category, notes, barcodes: [...barcodes, stranger.code] })) return;
  unknown.close();
  if (stranger.slot) openStock({ item: id, to: stranger.slot });
  else openPanel("item", id);
};

// ---- Labels ----

let printing = [];
function openPrint(labels) {
  printing = labels;
  byId("print-text").textContent = labels.length === 1 ? "One label for " + labels[0].name + "." : plural(labels.length, "label") + ".";
  show(byId("print"));
}
byId("print-slots").onclick = () => openPrint(allSlots().map(labelOf));
byId("edit-print").onsubmit = event => {
  event.preventDefault();
  const { copies, start } = event.target.elements;
  byId("print").close();
  cmLabels.print(printing.flatMap(label => Array(copies.valueAsNumber).fill(label)), start.valueAsNumber);
  start.value = 1;
};

// ---- Scanning ----

// Sends a barcode to whatever is open. Answers what the camera shows and whether it stays open.
function scanned(value) {
  const code = readCode(value);
  if (busy || !code || byId("print").open) return { good: false, more: true, text: "One moment…" };
  if (audit.open) return scanAudit(code);
  if (stock.open) return scanStock(code);
  if (editor.open) {
    const problem = addCode(code);
    editorStatus(problem);
    return { good: !problem, more: Boolean(problem), text: problem };
  }
  if (placeEditor.open) {
    if (placing.kind === "slot") placeFields.code.value = code;
    return { good: placing.kind === "slot", more: false };
  }
  const { item, slot } = lookUp(code);
  byId("scan-status").textContent = "";
  if (unknown.open) unknown.close();
  if (item) openPanel("item", item.id);
  else if (slot) openPanel("slot", slot.id);
  else openUnknown(code, panel.open && shown?.kind === "slot" ? shown.id : undefined);
  return { good: Boolean(item || slot), more: false };
}

function handScan(input) {
  const code = input.value;
  input.value = "";
  scanned(code);
}

byId("scan-form").onsubmit = event => {
  event.preventDefault();
  if (byId("scan").value.trim()) handScan(byId("scan"));
  else byId("scan-status").textContent = "Scan or type a barcode first.";
};
for (const camera of document.querySelectorAll(".use-camera")) camera.onclick = () => cmCamera.open(scanned);

// A handheld scanner types a barcode very fast and then presses Enter. It works wherever the cursor is.
let burst = { text: "", at: 0 };
document.addEventListener("keydown", event => {
  if (!model || byId("camera").open || event.ctrlKey || event.metaKey || event.altKey) return;
  const now = performance.now(), quick = now - burst.at < 60;
  if (event.key.length === 1) {
    if (!quick) {
      const field = event.target.matches?.("input, textarea, select") ? event.target : null;
      burst = { text: "", field, before: field?.value };
    }
    burst.text += event.key;
    burst.at = now;
  } else if (event.key === "Enter" && quick && burst.text.length >= 4) {
    const { text, field, before } = burst;
    burst = { text: "", at: 0 };
    event.preventDefault();
    event.stopPropagation();
    if (field) {
      field.value = before;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    scanned(text);
  }
}, true);

// ---- Starting ----

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.querySelector(".cancel")?.addEventListener("click", () => dialog.close());
}
for (const tab of document.querySelectorAll("[data-view]")) tab.onclick = () => showView(tab.dataset.view);
cmLayout.follow("order", () => { if (model) renderItems(); });
filter.oninput = renderItems;
place.onchange = renderItems;
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Home Inventory is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  model = await cmSession.request("inventory-list");
  render();
  byId("inventory-workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
