"use strict";

// The part of the inventory station that does everything else the Home Inventory website can: looking at and editing
// items, rooms, shelves and slots, counting a slot, the history and printing labels. It also manages the people. Only
// people with Inventory Control get here, except for `mine` and `own`, and apps-script/Station.js checks that again. station.js
// draws the screens and saves the changes.
window.cmManage = kit => {
  const { el, button } = cmKiosk;
  const { screen, note, begin, control, tile, readCode, sameCode, findItem, allSlots, pathOf, total, placesOf, loansOf, number, byName, numberOf, scanWith } = kit;
  const SHOWN = 60;
  const model = () => kit.me;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const plural = (count, word) => number(count) + " " + word + (count === 1 ? "" : "s");
  const letters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

  // ---- Finding things ----

  const rooms = () => [...model().places.rooms].sort(byName);
  const shelves = room => [...room.shelves].sort(byName);
  const slotsOf = shelf => [...shelf.slots].sort(byName);
  const findRoom = id => rooms().find(room => room.id === id);
  const findShelf = id => rooms().flatMap(room => room.shelves.map(shelf => ({ ...shelf, room }))).find(shelf => shelf.id === id);
  const findSlot = id => rooms().flatMap(room => room.shelves.flatMap(shelf => shelf.slots.map(slot => ({ ...slot, room, shelf })))).find(slot => slot.id === id);
  const inSlot = id => model().items.filter(item => item.slots[id]);
  const lookUp = code => {
    const item = model().items.find(one => one.barcodes.some(barcode => sameCode(barcode, code)));
    return item ? { item } : { slot: allSlots().find(slot => sameCode(slot.code, code)) };
  };

  // ---- Pieces of a screen ----

  const sheet = (title, back, label, heading, ...nodes) => {
    const node = el("div", { className: "device-sheet station-sheet" }, heading && el("h2", { textContent: heading }), ...nodes);
    screen(title, back, label, node);
    return node;
  };
  const actions = (...nodes) => el("div", { className: "station-actions" }, ...nodes);
  const line = (title, detail, run) => el("li", {}, el("button", { type: "button", onclick: run }, el("strong", { textContent: title }), detail && el("span", { textContent: detail })));
  const list = (...rows) => el("ul", { className: "station-list" }, ...rows);
  const fact = (label, value) => value ? el("div", {}, el("dt", { textContent: label }), el("dd", { className: "station-notes", textContent: value })) : false;
  const plain = { autocomplete: "off", autocorrect: "off", spellcheck: false };
  const field = (label, node, help) => el("label", { className: "device-field" }, el("span", {}, label, help && el("small", { textContent: " " + help })), node);
  const input = (value, max, more) => el("input", { ...plain, value: value || "", maxLength: max, ...more });
  function stepper(value, least, most, label, changed) {
    const box = el("input", { ...plain, type: "text", inputMode: "numeric", maxLength: 6, value, "aria-label": label });
    const amount = () => /^\d+$/.test(box.value) ? Number(box.value) : NaN;
    const set = next => { box.value = Math.min(most, Math.max(least, next)); changed?.(); };
    box.oninput = () => changed?.();
    const node = el("div", { className: "station-count" }, Object.assign(button("−", () => set((amount() || 0) - 1)), { ariaLabel: "One less, " + label }), box,
      Object.assign(button("+", () => set((amount() || 0) + 1)), { ariaLabel: "One more, " + label }));
    return { node, amount, set };
  }
  // Asks before something is deleted for good.
  function confirm(title, text, action, what, value, back, after, send = kit.save) {
    const status = note();
    const page = sheet("Delete", back, "Back", title, el("p", { textContent: text }), status,
      actions(button("Keep it", back, "device-large"), button(action, async () => { if (await send(what, value, status, page)) after(); }, "station-delete")));
  }

  // ---- Items ----

  function items(problem = "") {
    // The menu's tile sends a tap here.
    if (typeof problem !== "string") problem = "";
    const status = note(problem), found = el("ul", { className: "station-list" }), more = el("p", { className: "station-more" });
    const search = el("input", { ...plain, type: "search", enterKeyHint: "search", placeholder: "Name, category, place or barcode", "aria-label": "Search items" });
    const where = el("select", { "aria-label": "Show items in" }, new Option("Everywhere", ""), new Option("Not in a slot", "loose"), ...rooms().map(room => new Option(room.name, "room:" + room.id)),
      ...[...new Set(model().items.map(item => item.location?.trim()).filter(Boolean))].sort(collator.compare).map(name => new Option(name, "note:" + name)));
    const isAt = (item, place) => !place || (place === "loose" ? item.loose > 0 : place.startsWith("note:") ? item.location?.trim() === place.slice(5)
      : findRoom(place.slice(5))?.shelves.some(shelf => shelf.slots.some(slot => item.slots[slot.id])));
    function fill() {
      const words = search.value.trim().toLowerCase();
      const matches = model().items.filter(item => isAt(item, where.value) && [item.title, item.category, item.location, item.notes, ...item.barcodes, ...placesOf(item).map(({ path }) => path)]
        .some(text => (text || "").toLowerCase().includes(words)));
      found.replaceChildren(...matches.slice(0, SHOWN).map(item => line(item.title, [total(item) ? number(total(item)) + " here" : "None here", loansOf(item).length && "some checked out", item.category].filter(Boolean).join(" · "), () => itemPage(item.id))));
      more.textContent = matches.length > SHOWN ? "Type a name to see the other " + number(matches.length - SHOWN) + "." : matches.length ? plural(matches.length, "item") : model().items.length ? "Nothing matches that." : "The inventory is empty.";
    }
    search.oninput = where.onchange = fill;
    sheet("Items", control, "Back", "", el("div", { className: "station-ways" }, tile("scan", "Scan a barcode", kit.camera), tile("plus", "Add an item", () => begin("add"))),
      el("p", { className: "station-hint", textContent: "Scan an item or a shelf label to open it, or look it up here." }), status, field("Look up", search), field("Show", where), found, more);
    fill();
    scanWith(openCode(status));
  }
  const openCode = status => code => {
    const { item, slot } = lookUp(code);
    if (item) itemPage(item.id);
    else if (slot) slotPage(slot.id);
    else status.textContent = code + " isn’t in the inventory. Choose Add an item to add it.";
    return { good: Boolean(item || slot), more: !item && !slot, text: status.textContent };
  };

  function itemPage(id, back = items) {
    const item = findItem(id);
    if (!item) return items("This item was deleted.");
    const again = () => itemPage(id, back), places = placesOf(item), loans = loansOf(item);
    const history = (model().log || []).filter(entry => entry.item === id).slice(0, 5);
    sheet("Item", back, "Back", item.title,
      el("dl", { className: "station-facts" }, fact("Here", number(total(item))), loans.length > 0 && fact("Checked out", loans.map(loan => loan.who + (numberOf(loan.person) ? " · " + numberOf(loan.person) : "") + (loan.count > 1 ? " (" + number(loan.count) + ")" : "")).join("\n")),
        fact("Category", item.category && item.category + (item.kept ? " · can’t be checked out" : "")), fact("Location note", item.location), fact("Notes", item.notes), fact("Barcodes", item.barcodes.join("\n") || "None yet")),
      places.length > 0 && el("h3", { textContent: "Where it is" }),
      list(...places.map(({ id: slot, path, count }) => slot ? line(path, number(count), () => slotPage(slot, again)) : line(path, number(count) + " · put away", () => begin("move", { item: id, from: "" })))),
      actions(button("Add more", () => begin("add", { item: id }), "device-large"), total(item) > 0 && button("Move", () => begin("move", { item: id })), total(item) > 0 && button("Remove", () => begin("remove", { item: id })),
        button("Edit", () => edit(id, again)), item.barcodes.length > 0 && button("Print label", () => print([{ code: item.barcodes[0], name: item.title, detail: item.category }], again))),
      history.length > 0 && el("h3", { textContent: "Latest changes" }), history.length > 0 && historyList(history));
  }

  function edit(id, back = () => itemPage(id)) {
    const item = findItem(id);
    if (!item) return items("This item was deleted.");
    const status = note(), rows = el("ul", { className: "station-rows" });
    let codes = [...item.barcodes];
    const title = input(item.title, 120, { required: true }), category = input(item.category, 60), location = input(item.location, 100);
    const notes = el("textarea", { maxLength: 600, rows: 4, value: item.notes || "" }), typed = input("", 100, { "aria-label": "Another barcode", placeholder: "Scan or type another barcode" });
    const draw = () => rows.replaceChildren(...codes.map(code => el("li", {}, el("span", { textContent: code }), Object.assign(button("Take off", () => { codes = codes.filter(one => one !== code); draw(); }), { ariaLabel: "Take off barcode " + code }))));
    function add(value) {
      const code = readCode(value), other = code && lookUp(code);
      status.textContent = !code ? "Scan or type a barcode first." : other.item && other.item.id !== id ? code + " already belongs to " + other.item.title + "." : other.slot ? code + " is the label of " + other.slot.path + "." : "";
      if (status.textContent) return false;
      if (!codes.some(one => sameCode(one, code))) codes.push(code);
      draw();
      return true;
    }
    const make = () => {
      let code;
      do code = "I-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => letters[byte % letters.length]).join("");
      while (lookUp(code).item);
      add(code);
    };
    const form = el("form", { autocomplete: "off", onsubmit: async submitted => {
      submitted.preventDefault();
      if (typed.value.trim() && !add(typed.value)) return;
      if (await kit.save("save", { id, revision: item.revision, title: title.value, barcodes: codes, category: category.value, location: location.value, notes: notes.value }, status, page)) back();
    } }, field("Name", title), el("div", { className: "device-field" }, "Barcodes", rows, el("div", { className: "station-add" }, typed, button("Add", () => { if (add(typed.value)) typed.value = ""; })),
      el("div", { className: "station-actions" }, button("Scan with the camera", kit.camera), button("Make a barcode", make))),
    field("Category", category, "(optional)"), field("Location note", location, "(optional)"), field("Notes", notes, "(optional)"), status, el("button", { className: "device-large", textContent: "Save" }));
    const page = sheet("Edit item", back, "Back", item.title, form, el("h3", { textContent: "Delete it for good" }),
      el("p", { textContent: "This erases its name, barcodes and notes. If you’ve only run out, use Remove instead, which keeps them." }),
      button("Delete for good", () => confirm("Delete " + item.title + " for good?", "Its name, barcodes, notes and counts are erased, and you can’t undo it." + (total(item) ? " It still has " + number(total(item)) + " in the inventory." : "") + (loansOf(item).length ? " Some are checked out right now." : ""),
        "Delete for good", "delete", { id, revision: item.revision }, () => edit(id, back), () => items(item.title + " was deleted.")), "station-delete"));
    draw();
    scanWith(code => { const good = add(code); return { good, more: !good, text: status.textContent }; });
  }

  // Gives a new barcode to an item that is already on the list.
  function attach(code, after) {
    const status = note(), found = el("ul", { className: "station-list" }), search = el("input", { ...plain, type: "search", placeholder: "Name", "aria-label": "Search items" });
    const fill = () => found.replaceChildren(...model().items.filter(item => item.title.toLowerCase().includes(search.value.trim().toLowerCase())).slice(0, SHOWN).map(item => line(item.title, item.category, async () => {
      const { id, revision, title, category, location, notes, barcodes } = item;
      if (await kit.save("save", { id, revision, title, category, location, notes, barcodes: [...barcodes, code] }, status, page)) after(id);
    })));
    search.oninput = fill;
    const page = sheet("Add an item", control, "Back", "Which item has this barcode?", el("p", { textContent: code + " will be added to it." }), status, search, found);
    fill();
  }

  // ---- Rooms, shelves and slots ----

  const labelOf = slot => ({ code: slot.code, name: slot.name, detail: slot.room.name + " › " + slot.shelf.name });
  const labels = test => rooms().flatMap(room => shelves(room).flatMap(shelf => slotsOf(shelf).map(slot => ({ ...slot, room, shelf })))).filter(test).map(labelOf);

  function roomList(problem = "") {
    if (typeof problem !== "string") problem = "";
    const status = note(problem), every = labels(() => true);
    sheet("Rooms, shelves and slots", control, "Back", "", status, list(...rooms().map(room => line(room.name, plural(room.shelves.length, "shelf").replace("shelfs", "shelves") + " · " + plural(room.shelves.reduce((sum, shelf) => sum + shelf.slots.length, 0), "slot"), () => roomPage(room.id)))),
      !rooms().length && el("p", { textContent: "Add a room first, such as Kitchen or Garage. Then add its shelves and slots." }),
      actions(button("Add a room", () => placeForm("room", {}, roomList), "device-large"), button("Scan a shelf label", kit.camera), every.length > 0 && button("Print every label", () => print(every, roomList))));
    scanWith(openCode(status));
  }

  function roomPage(id) {
    const room = findRoom(id);
    if (!room) return roomList("This room was deleted.");
    const again = () => roomPage(id), own = labels(slot => slot.room.id === id);
    sheet("Room", roomList, "Rooms", room.name, list(...shelves(room).map(shelf => line(shelf.name, plural(shelf.slots.length, "slot"), () => shelfPage(shelf.id)))), !room.shelves.length && el("p", { textContent: "No shelves yet." }),
      actions(button("Add a shelf", () => placeForm("shelf", { parent: id }, again), "device-large"), button("Rename", () => placeForm("room", room, again)), own.length > 0 && button("Print labels", () => print(own, again)), remove("room", room, again, roomList)));
  }

  function shelfPage(id) {
    const shelf = findShelf(id);
    if (!shelf) return roomList("This shelf was deleted.");
    const again = () => shelfPage(id), up = () => roomPage(shelf.room.id), own = labels(slot => slot.shelf.id === id);
    const inside = slot => { const here = inSlot(slot.id); return here.slice(0, 3).map(item => item.title + " × " + number(item.slots[slot.id])).join(", ") + (here.length > 3 ? " and " + (here.length - 3) + " more" : "") || "Empty"; };
    sheet("Shelf", up, shelf.room.name, shelf.name, list(...slotsOf(shelf).map(slot => line(slot.name, inside(slot), () => slotPage(slot.id)))), !shelf.slots.length && el("p", { textContent: "No slots yet." }),
      actions(button("Add slots", () => slotsForm(shelf, again), "device-large"), button("Rename or move", () => placeForm("shelf", { ...shelf, parent: shelf.room.id }, again)), own.length > 0 && button("Print labels", () => print(own, again)), remove("shelf", shelf, again, up)));
  }

  function slotPage(id, back) {
    const slot = findSlot(id);
    if (!slot) return roomList("This slot was deleted.");
    const again = () => slotPage(id, back), up = () => shelfPage(slot.shelf.id), here = inSlot(id), path = pathOf(id);
    const history = (model().log || []).filter(entry => entry.from === path || entry.to === path).slice(0, 5);
    sheet("Slot", back || up, back ? "Back" : slot.shelf.name, path, here.length ? list(...here.map(item => line(item.title, number(item.slots[id]), () => itemPage(item.id, again)))) : el("p", { textContent: "This slot is empty." }),
      actions(button("Add to this slot", () => begin("add", { to: id }), "device-large"), here.length > 0 && button("Move something", () => begin("move", { from: id })), here.length > 0 && button("Remove something", () => begin("remove", { from: id })),
        button("Count it", () => audit(id, again))),
      el("p", { className: "station-hint", textContent: "Label " + slot.code + " · " + (slot.checked ? "Last counted " + kit.day(slot.checked) : "Not counted yet") }),
      actions(button("Rename or change label", () => placeForm("slot", slot, again)), button("Print label", () => print([labelOf(slot)], again)), remove("slot", slot, again, up)),
      history.length > 0 && el("h3", { textContent: "Latest changes" }), history.length > 0 && historyList(history));
  }

  function remove(kind, place, back, after) {
    return button("Delete", () => {
      const inside = labels(slot => [slot.id, slot.shelf.id, slot.room.id].includes(place.id)).length;
      const things = allSlots().filter(slot => [slot.id, findSlot(slot.id).shelf.id, slot.room.id].includes(place.id)).reduce((sum, slot) => sum + inSlot(slot.id).reduce((all, item) => all + item.slots[slot.id], 0), 0);
      confirm("Delete " + place.name + "?", [kind !== "slot" && inside && "Its " + plural(inside, "slot") + " will be deleted too.", things && "What’s inside stays in the inventory, not in a slot.", "You can’t undo it."].filter(Boolean).join(" "), "Delete " + kind, "place-delete", { id: place.id }, back, after);
    }, "station-delete");
  }

  // Adds or changes a room, a shelf or a slot. A new shelf also gets its slots.
  function placeForm(kind, place, back) {
    const fresh = !place.id, id = place.id || crypto.randomUUID(), status = note();
    const name = input(place.name, 60, { required: true, placeholder: { room: "Kitchen", shelf: "Pantry shelf 1", slot: "Slot 1" }[kind] });
    const room = kind === "shelf" && !fresh && el("select", {}, ...rooms().map(one => new Option(one.name, one.id)));
    if (room) room.value = place.parent;
    const slots = kind === "shelf" && fresh && stepper(4, 0, 50, "how many slots"), code = kind === "slot" && input(place.code, 100, { required: true });
    // The ids stay the same when this is tried again, so slots can't be added twice.
    const ids = Array.from({ length: 50 }, () => crypto.randomUUID());
    const page = sheet((fresh ? "Add a " : "Change ") + kind, back, "Back", fresh ? "" : place.name, el("form", { autocomplete: "off", onsubmit: async submitted => {
      submitted.preventDefault();
      if (slots && !(slots.amount() <= 50)) { status.textContent = "Add up to 50 slots at a time."; return; }
      const value = { kind, id, name: name.value, ...(kind === "shelf" && { parent: room ? room.value : place.parent, slots: slots ? ids.slice(0, slots.amount()) : [] }), ...(code && { code: readCode(code.value) }) };
      if (await kit.save("place-save", value, status, page)) (fresh ? { room: roomPage, shelf: shelfPage }[kind] : () => back())(id);
    } }, field("Name", name), room && field("Room", room), slots && el("div", { className: "device-field" }, "How many slots", slots.node), code && field("Label barcode", code, "(scan to change it)"), status, el("button", { className: "device-large", textContent: "Save" })));
    if (code) scanWith(value => { code.value = value; return { good: true, more: false }; });
  }
  function slotsForm(shelf, back) {
    const status = note(), count = stepper(1, 1, 50, "how many slots"), ids = Array.from({ length: 50 }, () => crypto.randomUUID());
    const page = sheet("Add slots", back, "Back", shelf.name, el("p", { textContent: "How many slots do you want to add?" }), count.node, status, button("Add slots", async () => {
      const many = count.amount();
      if (!(many >= 1 && many <= 50)) { status.textContent = "Add up to 50 slots at a time."; return; }
      if (await kit.save("place-save", { kind: "shelf", id: shelf.id, parent: shelf.room.id, name: shelf.name, slots: ids.slice(0, many) }, status, page)) back();
    }, "device-large"));
  }

  // ---- Counting a slot ----

  function chooseSlot(problem = "") {
    if (typeof problem !== "string") problem = "";
    const status = note(problem), search = el("input", { ...plain, type: "search", placeholder: "Room, shelf or slot", "aria-label": "Search slots" }), found = el("ul", { className: "station-list" }), more = el("p", { className: "station-more" });
    const fill = () => {
      const matches = allSlots().filter(slot => slot.path.toLowerCase().includes(search.value.trim().toLowerCase()));
      found.replaceChildren(...matches.slice(0, SHOWN).map(slot => { const { checked } = findSlot(slot.id); return line(slot.path, checked ? "Last counted " + kit.day(checked) : "Not counted yet", () => audit(slot.id, chooseSlot)); }));
      more.textContent = matches.length > SHOWN ? "Type to see the other " + number(matches.length - SHOWN) + "." : matches.length ? "" : allSlots().length ? "Nothing matches that." : "There are no slots yet. Add them under Rooms, shelves and slots.";
    };
    search.oninput = fill;
    sheet("Count a slot", control, "Back", "Which slot are you counting?", button("Scan the shelf label", kit.camera, "station-scan"), status, search, found, more);
    fill();
    scanWith(code => {
      const { slot } = lookUp(code);
      if (slot) audit(slot.id, chooseSlot);
      else status.textContent = "That isn’t a shelf label.";
      return { good: Boolean(slot), more: !slot, text: status.textContent };
    });
  }

  function audit(id, back) {
    const path = pathOf(id), status = note(), rows = el("ul", { className: "station-rows" }), counts = new Map(inSlot(id).map(item => [item.id, ""]));
    const op = crypto.randomUUID();
    const extra = el("select", { "aria-label": "Something else is here" });
    const draw = () => {
      rows.replaceChildren(...[...counts].map(([key, value]) => {
        const item = findItem(key), listed = item.slots[id] || 0;
        const count = stepper(value, 0, 100000, item.title, () => counts.set(key, count.amount()));
        return el("li", {}, el("span", {}, el("strong", { textContent: item.title }), el("small", { textContent: listed ? "The list says " + number(listed) : "Not listed here" })), count.node, listed > 0 && Object.assign(button("Same", () => count.set(listed)), { ariaLabel: item.title + " matches the list" }));
      }), ...(counts.size ? [] : [el("li", { textContent: "Nothing is listed here. If the slot is empty, save the count." })]));
      extra.replaceChildren(new Option("Choose an item, or scan it", ""), ...model().items.filter(item => !counts.has(item.id)).map(item => new Option(item.title, item.id)));
    };
    extra.onchange = () => { if (extra.value) counts.set(extra.value, 1); draw(); };
    const page = sheet("Count a slot", back, "Back", path, el("p", { textContent: "Scan each thing once for every one you find, or type how many there are." }), rows, field("Something else is here", extra), status,
      actions(button("Save the count", async () => {
        const missing = [...counts].find(([, count]) => !(count !== "" && count >= 0 && count <= 100000));
        if (missing) { status.textContent = "Enter how many " + findItem(missing[0]).title + " you found. Use 0 if there are none."; return; }
        if (await kit.save("audit", { op, slot: id, counts: Object.fromEntries(counts) }, status, page)) slotPage(id);
      }, "device-large"), button("Scan with the camera", kit.camera)));
    draw();
    scanWith(code => {
      const { item, slot } = lookUp(code);
      if (item) { counts.set(item.id, (Number(counts.get(item.id)) || 0) + 1); draw(); }
      status.textContent = item ? item.title + ": " + counts.get(item.id) + " counted" : slot ? slot.id === id ? "This is the right slot." : "That is " + slot.path + "." : code + " isn’t in the inventory. Add it after the count.";
      return { good: Boolean(item) || slot?.id === id, more: true, text: status.textContent };
    });
  }

  // ---- History ----

  const when = value => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  // Keep this the same as describe in inventory-pages/inventory.js.
  function describe(entry) {
    const what = entry.count === undefined ? "" : number(entry.count) + " × " + entry.title;
    if (entry.kind === "add") return ["Added " + what, "To " + entry.to];
    if (entry.kind === "remove") return ["Removed " + what, "From " + entry.from];
    if (entry.kind === "move") return ["Moved " + what, "From " + entry.from + " to " + entry.to];
    if (entry.kind === "out") return ["Checked out " + what, "To " + entry.who + ", from " + entry.from];
    if (entry.kind === "in") return ["Checked in " + what, "From " + entry.who + ", to " + entry.to];
    if (entry.kind === "change") return [entry.title, ""];
    if (!entry.item) return ["Count: everything matched", entry.to];
    return ["Count: " + entry.title + " was " + number(entry.was) + ", now " + number(entry.count), entry.to];
  }
  const historyList = entries => el("ul", { className: "station-rows" }, ...entries.map(entry => {
    const [what, where] = describe(entry);
    return el("li", {}, el("span", {}, el("strong", { textContent: what }), where && el("small", { textContent: where }), el("small", { textContent: when(entry.at) + (entry.by ? " · by " + entry.by : "") })));
  }));
  function history() {
    const log = model().log || [], rows = el("div"), more = button("Show more", () => { shown += SHOWN; draw(); });
    let shown = SHOWN;
    const draw = () => { rows.replaceChildren(historyList(log.slice(0, shown))); more.hidden = log.length <= shown; };
    sheet("History", control, "Back", "", log.length ? rows : el("p", { textContent: "Nothing yet." }), more);
    draw();
  }

  // ---- People ----

  const digits = { inputMode: "numeric", maxLength: 10, pattern: "[0-9]{1,10}", title: "1 to 10 digits" };
  // The website's list of people has the same words.
  const mayDo = person => "User number " + person.number + (person.view ? " · sees only their own things" : person.limited ? " · check out and in only" : " · Inventory Control too") + (person.off ? " · turned off" : "");

  function people(problem = "") {
    if (typeof problem !== "string") problem = "";
    // Someone who just gave up their own Inventory Control goes back to the menu.
    if (!model().team) return kit.menu();
    const team = [...model().team].sort(byName);
    sheet("People", control, "Back", "", note(problem), actions(button("Add a person", () => personForm(), "device-large")),
      list(...team.map(person => line(person.name + (person.id === model().person.id ? " (you)" : ""), mayDo(person), () => personForm(person.id)))));
  }

  // `draft` is a new person whose PIN isn’t chosen yet.
  function personForm(id, draft) {
    const person = id && model().team?.find(one => one.id === id);
    if (id && !person) return people("This person was deleted.");
    const status = note(), own = person?.id === model().person.id, key = id || draft?.id || crypto.randomUUID();
    const taken = new Set(model().team.map(one => Number(one.number)));
    let free = 101;
    while (taken.has(free)) free += 1;
    const name = input(person?.name || draft?.name, 80, { required: true }), user = input(person?.number || draft?.number || String(free), 10, { ...digits, required: true });
    const access = el("select", {}, new Option("See their own things only", "view"), new Option("Check out and check in only", "limited"), new Option("Check out, check in, and use Inventory Control", "control"));
    const level = one => one?.view ? "view" : one?.limited ?? true ? "limited" : "control";
    access.value = level(person || draft);
    const again = () => personForm(id);
    const page = sheet(person ? "Edit person" : "Add a person", people, "People", person ? person.name + (own ? " (you)" : "") : "", el("form", { autocomplete: "off", onsubmit: async submitted => {
      submitted.preventDefault();
      const value = { id: key };
      if (name.value.trim() !== person?.name) value.name = name.value;
      if (user.value !== person?.number) value.number = user.value;
      if (!person || access.value !== level(person)) Object.assign(value, { limited: access.value !== "control", view: access.value === "view" });
      if (Object.keys(value).length === 1) return people();
      if (!person) return newPin(name.value.trim(), "add", value, () => personForm(undefined, value));
      if (await kit.savePerson("save", value, status, page)) people(name.value.trim() + " is saved.");
    } }, field("Name", name), field("User number", user),
    field("They can", access), el("p", { className: "station-hint", textContent: "Someone who only sees their own things needs a person with Inventory Control to check anything out or in. Inventory Control also lets people delete things and change people, including who has Inventory Control." }),
    status, el("button", { className: "device-large", textContent: person ? "Save" : "Next" })),
    person && actions(button("Change PIN", () => newPin(person.name, "save", { id }, again)), button(person.off ? "Turn on" : "Turn off", async () => {
      if (await kit.savePerson("save", { id, off: !person.off }, status, page)) people(person.name + " is turned " + (person.off ? "on." : "off, and can’t sign in here."));
    }), button("Delete", () => confirm("Delete " + person.name + "?", "Their user number and PIN stop working." + (model().loans.some(loan => loan.person === id) ? " What they have checked out stays checked out to them." : "") + " You can’t undo it.",
      "Delete person", "delete", { id }, again, () => people(person.name + " was deleted."), kit.savePerson), "station-delete")));
  }

  // Digits stay visible here, because this person has to tell someone else the PIN.
  function newPin(name, what, value, back) {
    ask(what === "add" ? "Add a person" : "Change PIN", back, "Back", "Choose a PIN for " + name + ", 4 to 8 digits. Write it down now. It can’t be shown again.", { action: "Save", secret: false }, async (pin, status, pad) => {
      status.textContent = shortPin(pin) || "";
      if (!status.textContent && await kit.savePerson(what, { ...value, pin }, status, pad)) people(name + (what === "add" ? " is saved." : " has a new PIN."));
    });
  }

  // A keypad like the one for signing in. `run` gets what was typed, and where to say and block things while saving.
  function ask(title, back, label, prompt, more, run) {
    const pad = kit.keypad({ prompt, max: 8, secret: true, ...more, enter: (typed, status) => run(typed, status, pad) });
    screen(title, back, label, pad);
  }
  const shortPin = pin => pin.length < 4 && "Use 4 to 8 digits for the PIN.";

  // The whole menu of someone who only sees what is checked out to them.
  function own() {
    const { person, mine: things } = model();
    sheet("Hi, " + person.name, undefined, undefined, "Checked out to you", things.length ? el("ul", { className: "station-rows" }, ...things.map(({ title, count, day, due }) => el("li", {}, el("span", {}, el("strong", { textContent: (count > 1 ? number(count) + " × " : "") + title }),
      el("small", { textContent: "Since " + kit.day(day) + (due ? " · due back " + kit.day(due) : "") }))))) : el("p", { textContent: "Nothing right now." }),
    el("p", { className: "station-hint", textContent: "Ask someone with Inventory Control to check things out or in for you." }), actions(button("My number and PIN", mine)));
  }

  // Everyone can change their own user number and PIN.
  function mine() {
    const { person } = model();
    sheet("My number and PIN", kit.menu, "Menu", person.name, el("p", { textContent: "Your user number is " + person.number + "." }),
      el("div", { className: "station-ways" }, tile("key", "Change my PIN", myPin), tile("person", "Change my number", myNumber)));
  }
  function saved(text) {
    screen("Done", undefined, undefined, el("div", { className: "device-message", role: "status" }, el("span", { className: "device-check", "aria-hidden": "true", textContent: "✓" }), el("h1", { textContent: "Saved" }),
      el("p", { textContent: text }), el("div", { className: "station-after" }, button("Menu", kit.menu, "device-large"))));
  }
  function myPin() {
    const { number: own } = model().person, title = "Change my PIN";
    ask(title, mine, "Back", "Enter your current PIN.", { action: "Next" }, async (current, status, pad) => {
      // Without a new PIN this only checks the current one.
      if (await kit.saveMine({ number: own, pin: "", current }, status, pad)) choose("");
      function choose(problem) {
        ask(title, mine, "Back", "Enter a new PIN, 4 to 8 digits.", { action: "Next", problem }, (pin, status) => {
          status.textContent = shortPin(pin) || "";
          if (status.textContent) return;
          ask(title, mine, "Back", "Enter the new PIN again.", { action: "Save" }, async (twice, status, pad) => {
            if (twice !== pin) return choose("Those two PINs were different. Choose a new PIN again.");
            if (await kit.saveMine({ number: own, pin, current }, status, pad)) saved("Next time, sign in with your new PIN.");
          });
        });
      }
    });
  }
  function myNumber() {
    const { number: own } = model().person, title = "Change my number";
    ask(title, mine, "Back", "Enter your new user number.", { action: "Next", max: 10, secret: false }, (user, status) => {
      if (user === own) { status.textContent = "That’s already your user number."; return; }
      ask(title, myNumber, "Back", "Enter your PIN.", { action: "Save" }, async (current, status, pad) => {
        if (await kit.saveMine({ number: user, pin: "", current }, status, pad)) saved("Next time, sign in with user number " + user + ".");
      });
    });
  }

  // ---- Labels ----

  function print(chosen, back) {
    const copies = stepper(1, 1, 30, "copies of each"), start = stepper(1, 1, 30, "first free label on the sheet"), status = note();
    sheet("Print labels", back, "Back", chosen.length === 1 ? "One label for " + chosen[0].name : plural(chosen.length, "label"),
      el("div", { className: "device-field" }, "Copies of each", copies.node), el("div", { className: "device-field" }, "First free label on the sheet", start.node),
      el("p", { textContent: "They fit Letter sheets of 30 labels (1 × 2⅝ inches, such as Avery 5160). Plain paper works too. Print at 100% size. The iPad needs an AirPrint printer." }), status,
      button("Print", () => {
        const many = copies.amount(), first = start.amount();
        if (!(many >= 1 && many <= 30 && first >= 1 && first <= 30)) { status.textContent = "Use numbers from 1 to 30."; return; }
        cmLabels.print(chosen.flatMap(label => Array(many).fill(label)), first);
      }, "device-large"));
  }

  return { items, rooms: roomList, count: chooseSlot, history, edit, attach, people, mine, own };
};
