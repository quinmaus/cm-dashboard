// Home Inventory at inventory.charlesmaus.com: what a person owns, and which slot of which shelf it is in.
// Everything is in the shared storage service, under one prefix per person:
//   item.<id>  one thing, its barcodes, how many are in each slot and how many are in no slot ("loose")
//   places     rooms, each with shelves, each with slots. Every slot has a barcode of its own
//   log        the latest changes to the counts
//   kept       the names of the categories that can't be checked out
const INVENTORY_PERSON_LIMIT = 500000;
const INVENTORY_ITEM_LIMIT = 1000;
const INVENTORY_COUNT_LIMIT = 100000;
const INVENTORY_BARCODE_LIMIT = 10;
const INVENTORY_ROOM_LIMIT = 40;
const INVENTORY_SHELF_LIMIT = 300;
const INVENTORY_SLOT_LIMIT = 1000;
const INVENTORY_NEW_SLOTS_LIMIT = 50;
const INVENTORY_LOG_LIMIT = 200;

function inventoryPrefix_(email) {
  return "inventory." + emailDigest_(email.toLowerCase()) + ".";
}

function inventoryItems_(records, email) {
  const prefix = inventoryPrefix_(email) + "item.";
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json));
}

// Items were in Script Properties before there were rooms and shelves.
function inventoryOldItems_(properties, email) {
  const prefix = inventoryPrefix_(email);
  return Object.entries(properties).filter(([key]) => key.startsWith(prefix)).map(([key, json]) => [key, JSON.parse(json)]);
}

// For Checkout, which suggests these names.
function inventoryTitles_(records, email) {
  return [...inventoryItems_(records, email),
    ...inventoryOldItems_(PropertiesService.getScriptProperties().getProperties(), email).map(([, item]) => item)].map(item => item.title);
}

// Call it with the lock held. The old copy is deleted only after the storage service has the new one.
function inventoryMove_(store, old, cloud, prefix, records) {
  const set = {};
  for (const [, { quantity, ...item }] of old) {
    const key = prefix + "item." + item.id;
    if (!records[key]) set[key] = JSON.stringify({ ...item, barcodes: [], loose: quantity || 1, slots: {} });
  }
  if (Object.keys(set).length) cloud.setProperties(set);
  Object.assign(records, set);
  old.forEach(([key]) => store.deleteProperty(key));
}

// A UPC barcode is the same as an EAN barcode that starts with 0, and scanners send either one.
// Keep this the same as readCode in inventory-pages/inventory.js.
function inventoryCode_(value) {
  const code = typeof value === "string" ? value.trim() : "";
  if (!/^[\x20-\x7e]{1,100}$/.test(code)) throw new Error("A barcode can have up to 100 letters, numbers and symbols.");
  return /^0\d{12}$/.test(code) ? code.slice(1) : code;
}

const inventorySameCode_ = (a, b) => a.toUpperCase() === b.toUpperCase();

function inventoryCount_(value, least) {
  if (!Number.isInteger(value) || value < least || value > INVENTORY_COUNT_LIMIT) {
    throw new Error("Enter how many, from " + least + " to 100,000.");
  }
  return value;
}

function inventorySlots_(places) {
  return places.rooms.flatMap(room => room.shelves.flatMap(shelf => shelf.slots.map(slot =>
    ({ slot, shelf, room, name: [room.name, shelf.name, slot.name].join(" › ") }))));
}

function inventoryNewCode_(taken) {
  const letters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  for (;;) {
    const code = "S-" + Array.from({ length: 6 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
    if (!taken.has(code)) {
      taken.add(code);
      return code;
    }
  }
}

// Throws if another item or slot already has this barcode.
function inventoryFree_(code, items, places, own) {
  const item = items.find(other => other.id !== own && other.barcodes.some(barcode => inventorySameCode_(barcode, code)));
  if (item) throw new Error("The barcode " + code + " already belongs to " + item.title + ".");
  const place = inventorySlots_(places).find(({ slot }) => slot.id !== own && inventorySameCode_(slot.code, code));
  if (place) throw new Error("The barcode " + code + " already belongs to " + place.name + ".");
}

const inventoryCountIn_ = (item, id) => (id ? item.slots[id] : item.loose) || 0;
const inventoryTotal_ = item => item.loose + Object.values(item.slots).reduce((sum, count) => sum + count, 0);

function inventorySetCount_(item, id, count) {
  if (!id) item.loose = count;
  else if (count) item.slots[id] = count;
  else delete item.slots[id];
}

// An empty id is for things that aren't in a slot.
function inventoryTake_(item, id, count) {
  const here = inventoryCountIn_(item, id);
  if (count > here) {
    throw new Error((here ? "Only " + here : "None") + (id ? here === 1 ? " is in this slot." : " are in this slot." : here === 1 ? " isn’t in a slot." : " are outside a slot."));
  }
  inventorySetCount_(item, id, here - count);
}

function inventoryPut_(item, id, count) {
  inventorySetCount_(item, id, inventoryCount_(inventoryCountIn_(item, id) + count, 1));
}

const inventorySlotName_ = (places, id) => id ? inventorySlots_(places).find(({ slot }) => slot.id === id)?.name : "Not in a slot";

// Whether this item is in a category that the owner doesn't let anyone check out. `records` has everything under the owner's prefix.
function inventoryKept_(records, email, item) {
  const category = (item.category || "").trim().toLowerCase();
  return Boolean(category) && JSON.parse(records[inventoryPrefix_(email) + "kept"] || "[]").some(name => name.toLowerCase() === category);
}

const inventorySize_ = values => Object.entries(values).reduce((sum, [key, text]) => sum + key.length + text.length, 0);

// `by` is the person at an inventory station (Station.js) who made this change. The owner's own changes have none.
function inventoryRequest_(claims, action, value, by) {
  value = value || {};
  const actions = ["inventory-list", "inventory-save", "inventory-delete", "inventory-place-save", "inventory-place-delete",
    "inventory-stock", "inventory-audit", "inventory-kept-save"];
  if (!actions.includes(action)) throw new Error("Invalid Inventory action.");
  const store = PropertiesService.getScriptProperties();
  const email = claims.email;
  platformAccess_(email, "inventory", claims);
  const prefix = inventoryPrefix_(email);
  const cloud = cloudStore_();
  const properties = store.getProperties();
  // Things that are checked out are in no slot, so they are listed next to the counts.
  const lent = checkoutPrefix_(email);
  const withLoans = platformCanUse_(email, "checkout", claims);
  const readAll = () => cloud.getProperties(prefix, ...(withLoans ? [lent] : []));
  const own = all => Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(prefix)));
  let out = {};
  const readOut = all => {
    out = Object.fromEntries(checkoutItems_(all, lent).filter(thing => thing.linked)
      .map(thing => [thing.id, checkoutOut_(thing.loans).map(({ who, count, day }) => ({ who, count, day }))]).filter(([, loans]) => loans.length));
  };
  const list = records => {
    const files = platformCanUse_(email, "files", claims);
    const home = platformCanUse_(email, "home", claims);
    const maintenance = home ? Object.entries(properties)
      .filter(([key]) => key.startsWith(everydayPrefix_(email))).map(([, json]) => JSON.parse(json))
      .filter(item => item.type === "maintenance").map(({ id, title, day }) => ({ id, title, day })) : [];
    const items = inventoryItems_(records, email).map(item => ({
      ...item, file: files ? item.file : "", maintenanceId: home ? item.maintenanceId : ""
    })).sort((a, b) => a.title.localeCompare(b.title));
    return { items, places: JSON.parse(records[prefix + "places"] || '{"rooms":[]}'),
      log: JSON.parse(records[prefix + "log"] || "[]"), kept: JSON.parse(records[prefix + "kept"] || "[]"), lends: withLoans, out, files, home, maintenance };
  };
  if (action === "inventory-list" && !inventoryOldItems_(properties, email).length) {
    const all = readAll();
    readOut(all);
    return list(own(all));
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const all = readAll();
    readOut(all);
    const records = own(all);
    const old = inventoryOldItems_(store.getProperties(), email);
    if (old.length) inventoryMove_(store, old, cloud, prefix, records);
    if (action === "inventory-list") return list(records);
    const items = inventoryItems_(records, email);
    const places = JSON.parse(records[prefix + "places"] || '{"rooms":[]}');
    const log = JSON.parse(records[prefix + "log"] || "[]");
    const itemKey = item => prefix + "item." + item.id;
    const slotName = id => inventorySlotName_(places, id);
    const countIn = inventoryCountIn_, setCount = inventorySetCount_;
    const note = entry => { log.unshift({ op: value.op, at: new Date().toISOString(), ...entry, ...(by && { by }) }); };
    // The owner's history also shows what people at a station did to items and places, not only to the counts.
    const change = text => { if (by) note({ kind: "change", title: text }); };
    // Saves everything that changed in one step, so counts and their history always match.
    const write = ({ changed = [], remove = [], withPlaces, withLog, kept }) => {
      const set = {};
      if (kept) set[prefix + "kept"] = JSON.stringify(kept);
      changed.forEach(item => { set[itemKey(item)] = JSON.stringify(item); });
      if (withPlaces) set[prefix + "places"] = JSON.stringify(places);
      if (withLog || by) set[prefix + "log"] = JSON.stringify(log.slice(0, INVENTORY_LOG_LIMIT));
      const size = inventorySize_;
      const next = { ...records, ...set };
      remove.forEach(key => { delete next[key]; });
      if (size(next) > INVENTORY_PERSON_LIMIT && size(next) > size(records)) {
        throw new Error("Home Inventory is full. Delete items you no longer have.");
      }
      cloud.update({ set, remove });
      return list(next);
    };
    const mustHave = id => {
      const item = items.find(other => other.id === id);
      if (!item) throw new Error("This item was deleted. Reload the page.");
      return item;
    };
    const mustPlace = id => {
      if (id !== "" && !slotName(id)) throw new Error("This slot was deleted. Reload the page.");
      return id;
    };

    if (action === "inventory-kept-save") {
      if (!Array.isArray(value.categories) || value.categories.length > INVENTORY_ITEM_LIMIT) throw new Error("Choose the categories again.");
      const kept = new Map(value.categories.map(name => scheduleText_(name, 60)).map(name => [name.toLowerCase(), name]));
      return write({ kept: [...kept.values()] });
    }
    if (action === "inventory-stock" || action === "inventory-audit") {
      if (!scheduleId_(value.op)) throw new Error("Choose a valid change.");
      // Trying again after a lost answer must not count things twice.
      if (log.some(entry => entry.op === value.op)) return list(records);
    }
    // Adds, removes or moves some of one item. No `from` means they are new, and no `to` means they are gone.
    if (action === "inventory-stock") {
      const item = mustHave(value.id);
      const count = inventoryCount_(value.count, 1);
      const from = value.from === undefined ? undefined : mustPlace(value.from);
      const to = value.to === undefined ? undefined : mustPlace(value.to);
      if (from === to) throw new Error("Choose two different places.");
      if (from !== undefined) inventoryTake_(item, from, count);
      if (to !== undefined) inventoryPut_(item, to, count);
      note({ kind: from === undefined ? "add" : to === undefined ? "remove" : "move", item: item.id, title: item.title, count,
        ...(from !== undefined && { from: slotName(from) }), ...(to !== undefined && { to: slotName(to) }) });
      return write({ changed: [item], withLog: true });
    }
    // Replaces the counts of a slot with what is really there.
    if (action === "inventory-audit") {
      if (!value.slot) throw new Error("Choose a slot.");
      const slotId = mustPlace(value.slot);
      const counts = Object.entries(value.counts || {});
      const changed = [];
      for (const [id, count] of counts) {
        const item = mustHave(id);
        const was = countIn(item, slotId);
        if (inventoryCount_(count, 0) === was) continue;
        setCount(item, slotId, count);
        changed.push(item);
        note({ kind: "audit", item: id, title: item.title, was, count, to: slotName(slotId) });
      }
      if (!changed.length) note({ kind: "audit", to: slotName(slotId) });
      inventorySlots_(places).find(({ slot }) => slot.id === slotId).slot.checked = planningDay_();
      return write({ changed, withPlaces: true, withLog: true });
    }

    if (!scheduleId_(value.id)) throw new Error("Choose a valid inventory item.");
    if (action === "inventory-place-save") {
      const { kind, id, parent } = value;
      const name = scheduleText_(value.name, 60);
      const known = places.rooms.some(room => room.id === id || room.shelves.some(shelf => shelf.id === id || shelf.slots.some(slot => slot.id === id)));
      const shelves = places.rooms.flatMap(room => room.shelves);
      const room = places.rooms.find(other => other.id === (kind === "room" ? id : parent));
      if (kind === "room") {
        if (room) room.name = name;
        else {
          if (places.rooms.length >= INVENTORY_ROOM_LIMIT) throw new Error("You can have up to " + INVENTORY_ROOM_LIMIT + " rooms.");
          places.rooms.push({ id, name, shelves: [] });
        }
      } else if (kind === "shelf") {
        if (!room) throw new Error("Choose a room for this shelf.");
        const added = value.slots || [];
        if (!Array.isArray(added) || added.length > INVENTORY_NEW_SLOTS_LIMIT || !added.every(scheduleId_)) {
          throw new Error("Add up to " + INVENTORY_NEW_SLOTS_LIMIT + " slots at a time.");
        }
        const all = inventorySlots_(places).map(({ slot }) => slot);
        const fresh = [...new Set(added)].filter(slotId => !all.some(slot => slot.id === slotId));
        const shelf = shelves.find(other => other.id === id) || { id, slots: [] };
        if (!shelves.includes(shelf) && shelves.length >= INVENTORY_SHELF_LIMIT) throw new Error("You can have up to " + INVENTORY_SHELF_LIMIT + " shelves.");
        if (all.length + fresh.length > INVENTORY_SLOT_LIMIT) throw new Error("You can have up to " + INVENTORY_SLOT_LIMIT + " slots.");
        shelf.name = name;
        const taken = new Set([...all.map(slot => slot.code), ...items.flatMap(item => item.barcodes)].map(code => code.toUpperCase()));
        let number = Math.max(0, ...shelf.slots.map(slot => Number(/^Slot (\d{1,6})$/.exec(slot.name)?.[1] || 0)));
        fresh.forEach(slotId => shelf.slots.push({ id: slotId, name: "Slot " + ++number, code: inventoryNewCode_(taken) }));
        // It can also move to another room.
        places.rooms.forEach(other => { other.shelves = other.shelves.filter(one => one.id !== id || other === room); });
        if (!room.shelves.includes(shelf)) room.shelves.push(shelf);
      } else if (kind === "slot") {
        const slot = inventorySlots_(places).find(place => place.slot.id === id)?.slot;
        if (!slot) throw new Error("This slot was deleted. Reload the page.");
        const code = inventoryCode_(value.code);
        inventoryFree_(code, items, places, id);
        Object.assign(slot, { name, code });
      } else throw new Error("Choose a room, a shelf or a slot.");
      change((known ? "Changed the " : "Added the ") + kind + " " + name);
      return write({ withPlaces: true });
    }
    // What was in a deleted place stays in the inventory, outside any slot.
    if (action === "inventory-place-delete") {
      const place = places.rooms.flatMap(room => [room, ...room.shelves.flatMap(shelf => [shelf, ...shelf.slots])]).find(one => one.id === value.id);
      if (place) change("Deleted " + place.name);
      const gone = inventorySlots_(places).filter(({ room, shelf, slot }) => [room.id, shelf.id, slot.id].includes(value.id));
      const changed = [];
      for (const { slot, name } of gone) {
        for (const item of items.filter(other => other.slots[slot.id])) {
          const count = item.slots[slot.id];
          note({ kind: "move", item: item.id, title: item.title, count, from: name, to: "Not in a slot" });
          setCount(item, slot.id, 0);
          item.loose += count;
          if (!changed.includes(item)) changed.push(item);
        }
      }
      places.rooms = places.rooms.filter(room => room.id !== value.id);
      places.rooms.forEach(room => {
        room.shelves = room.shelves.filter(shelf => shelf.id !== value.id);
        room.shelves.forEach(shelf => { shelf.slots = shelf.slots.filter(slot => slot.id !== value.id); });
      });
      return write({ changed, withPlaces: true, withLog: changed.length > 0 });
    }

    const previous = items.find(item => item.id === value.id);
    if (action === "inventory-delete" && !previous) return list(records);
    const barcodes = action === "inventory-save" ? [...new Set((value.barcodes || []).map(inventoryCode_))] : [];
    if ((previous?.revision || null) !== (value.revision || null)) {
      // A new item that was already saved, when the first answer was lost.
      if (previous && !value.revision && previous.title === value.title?.trim() && String(previous.barcodes) === String(barcodes)) return list(records);
      throw new Error("This item changed. Refresh Inventory and try again.");
    }
    if (action === "inventory-delete") change("Deleted " + previous.title + " for good");
    if (action === "inventory-delete") return write({ remove: [itemKey(previous)] });
    if (!previous && items.length >= INVENTORY_ITEM_LIMIT) {
      throw new Error("You can have up to 1,000 items. Delete one to make room.");
    }
    if (barcodes.length > INVENTORY_BARCODE_LIMIT) throw new Error("An item can have up to " + INVENTORY_BARCODE_LIMIT + " barcodes.");
    barcodes.forEach(code => inventoryFree_(code, items, places, value.id));
    const item = {
      id: value.id, revision: Utilities.getUuid(), title: scheduleText_(value.title, 120), barcodes,
      location: calendarText_(value.location || "", 100), category: calendarText_(value.category || "", 60),
      notes: calendarText_(value.notes || "", 600), file: previous?.file || "", maintenanceId: previous?.maintenanceId || "",
      loose: previous?.loose || 0, slots: previous?.slots || {}
    };
    if (Object.prototype.hasOwnProperty.call(value, "file")) {
      platformAccess_(email, "files", claims);
      item.file = calendarText_(value.file, 500);
      if (item.file && !/^https:\/\/files\.charlesmaus\.com\/[^\s\\]*$/i.test(item.file)) {
        throw new Error("Use an HTTPS link from files.charlesmaus.com.");
      }
    }
    if (Object.prototype.hasOwnProperty.call(value, "maintenanceId")) {
      platformAccess_(email, "home", claims);
      const id = value.maintenanceId;
      const linked = scheduleId_(id) && JSON.parse(store.getProperty(everydayPrefix_(email) + id) || "null");
      if (id && linked?.type !== "maintenance" && id !== previous?.maintenanceId) {
        throw new Error("Choose a maintenance item from Home & Errands.");
      }
      item.maintenanceId = id;
    }
    // Later changes to the count go through inventory-stock and inventory-audit.
    const first = previous ? 0 : inventoryCount_(value.count, 0);
    if (previous) change("Edited " + item.title);
    if (first) {
      const slot = mustPlace(value.slot || "");
      setCount(item, slot, first);
      note({ kind: "add", item: item.id, title: item.title, count: first, to: slotName(slot) });
    }
    return write({ changed: [item], withLog: first > 0 });
  } finally {
    lock.releaseLock();
  }
}
