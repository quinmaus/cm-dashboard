"use strict";

const byId = id => document.getElementById(id);
const editor = byId("editor");
const form = byId("edit-item");
const fields = form.elements;
const status = byId("status");
const filter = byId("filter");
const place = byId("place");
let model, editing, busy = false;

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function link(url, text) {
  const anchor = node("a", text);
  anchor.href = url;
  return anchor;
}

const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function renderPlaces() {
  const chosen = place.value;
  const places = [...new Set(model.items.map(item => item.location?.trim()).filter(Boolean))].sort(byTitle.compare);
  place.replaceChildren(new Option("All locations", ""), ...places.map(name => new Option(name, name)));
  place.value = places.includes(chosen) ? chosen : "";
  byId("place-field").hidden = !places.length;
}

// Items without a location or category go last.
function compareGroup(a, b) {
  const order = cmLayout.setting("order");
  if (order === "name") return 0;
  const [first, second] = [a, b].map(item => item[order]?.trim() || "");
  return Number(!first) - Number(!second) || byTitle.compare(first, second);
}

function render() {
  const query = filter.value.trim().toLowerCase();
  const matches = model.items.filter(item => (!place.value || item.location?.trim() === place.value) &&
    [item.title, item.location, item.category, item.notes].some(text => (text || "").toLowerCase().includes(query)))
    .sort((a, b) => compareGroup(a, b) || byTitle.compare(a.title, b.title));
  const count = byId("count");
  count.hidden = !model.items.length;
  count.textContent = matches.length === model.items.length
    ? model.items.length + (model.items.length === 1 ? " item" : " items")
    : "Showing " + matches.length + " of " + model.items.length + " items";
  const list = byId("item-list");
  list.replaceChildren();
  for (const item of matches) {
    const card = node("article");
    card.className = "card";
    card.append(node("h2", item.title),
      node("p", [item.location, item.category, "Quantity " + item.quantity].filter(Boolean).join(" · ")));
    if (item.notes) card.append(node("p", item.notes));
    const actions = node("div");
    actions.className = "inventory-actions";
    const edit = node("button", "Edit");
    edit.type = "button";
    edit.onclick = () => openItem(item);
    actions.append(edit);
    if (item.file) {
      const documentLink = link(item.file, "Receipt or manual");
      documentLink.target = "_blank";
      documentLink.rel = "noopener noreferrer";
      actions.append(documentLink);
    }
    const maintenance = model.maintenance.find(record => record.id === item.maintenanceId);
    if (maintenance) actions.append(link("https://errands.charlesmaus.com/?" + new URLSearchParams({ item: maintenance.id }),
      "Maintenance · " + maintenance.day));
    card.append(actions);
    list.append(card);
  }
  const empty = byId("empty");
  empty.hidden = Boolean(matches.length);
  empty.textContent = model.items.length ? "No matching items." : "No inventory items yet.";
}

function openItem(item) {
  editing = item || { id: crypto.randomUUID(), revision: null };
  form.reset();
  for (const name of ["title", "location", "category", "notes", "file"]) fields[name].value = item?.[name] || "";
  fields.quantity.value = item?.quantity || 1;
  fields.maintenanceId.replaceChildren(new Option("No maintenance record", ""),
    ...model.maintenance.map(record => new Option(record.title + " · " + record.day, record.id)));
  if (item?.maintenanceId && !model.maintenance.some(record => record.id === item.maintenanceId)) {
    fields.maintenanceId.add(new Option("Linked record unavailable", item.maintenanceId));
  }
  fields.maintenanceId.value = item?.maintenanceId || "";
  byId("file-field").hidden = fields.file.disabled = !model.files;
  byId("maintenance-field").hidden = fields.maintenanceId.disabled = !model.home;
  byId("editor-heading").textContent = item ? "Edit item" : "Add item";
  byId("editor-status").textContent = "";
  byId("remove").hidden = !item;
  editor.showModal();
}

async function load() {
  model = await cmSession.request("inventory-list");
  renderPlaces();
  render();
}

async function save(action, value) {
  if (busy) return;
  busy = true;
  editor.inert = true;
  byId("editor-status").textContent = "";
  try {
    await cmSession.request("inventory-" + action, { id: editing.id, revision: editing.revision, ...value });
    editor.close();
    status.textContent = "";
    await load();
  } catch (error) {
    (editor.open ? byId("editor-status") : status).textContent = error.message;
  } finally {
    editor.inert = false;
    busy = false;
  }
}

cmLayout.follow("order", () => { if (model) render(); });
filter.oninput = render;
place.onchange = render;
byId("new-item").onclick = () => openItem();
byId("cancel").onclick = () => editor.close();
byId("remove").onclick = () => {
  if (window.confirm("Delete this inventory item?")) save("delete");
};
editor.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
form.onsubmit = event => {
  event.preventDefault();
  const value = Object.fromEntries(new FormData(form));
  value.quantity = fields.quantity.valueAsNumber;
  save("save", value);
};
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
  await load();
  byId("inventory-workspace").hidden = false;
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
