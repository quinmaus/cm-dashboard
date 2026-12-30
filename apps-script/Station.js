// The inventory station, a page that a kiosk can have. People enter a user number and a PIN, which the kiosk's owner
// manages in Checkout, and then add, move, remove, check out or check in things from the owner's Home Inventory.
// The Kiosk Worker (kiosk/worker.js) sends these requests with the owner's grant. It counts wrong PINs and remembers
// who is signed in at the station, so everything here except "sign-in" trusts the person it names.
function stationRequest_(token, value) {
  const { email } = verifySession_(token, KIOSK_GRANT);
  value = value || {};
  platformAvailable_("kiosk");
  if (!platformCanUse_(email, "kiosk", undefined, true)) throw new Error("This kiosk isn’t available right now.");
  for (const [app, name] of [["inventory", "Home Inventory"], ["checkout", "Checkout"]]) {
    if (!platformCanUse_(email, app)) throw new Error("The station needs " + name + ", which isn’t available right now. Tell the person who set it up.");
  }
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  const claims = { email, ...(policy.generation !== undefined && { generation: policy.generation }) };
  const prefix = checkoutPrefix_(email), stockPrefix = inventoryPrefix_(email);
  const cloud = cloudStore_();
  const action = value.do;

  const signingIn = action === "sign-in";
  const people = checkoutPeople_({ [prefix + "people"]: cloud.getProperty(prefix + "people") }, prefix).filter(person => !person.off);
  const person = signingIn ? people.find(other => other.number === value.number) : people.find(other => other.id === value.person);
  if (signingIn && (typeof value.pin !== "string" || !person || checkoutPin_(email, person.id, value.pin) !== person.pin)) {
    return { wrong: true };
  }
  if (!person) return { ended: true };

  // What the station shows. Receipts and maintenance records stay with the owner.
  const show = (records = cloud.getProperties(prefix, stockPrefix)) => ({
    person: { id: person.id, name: person.name, number: person.number, control: !person.limited },
    people: people.map(({ id, name, number }) => ({ id, name, number })),
    // Only people with Inventory Control get what they need to look after the items.
    items: inventoryItems_(records, email).map(({ id, title, category, barcodes, loose, slots, notes, location, revision }) =>
      ({ id, title, category, barcodes, loose, slots, ...(!person.limited && { notes, location, revision }) }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    places: JSON.parse(records[stockPrefix + "places"] || '{"rooms":[]}'),
    ...(!person.limited && { log: JSON.parse(records[stockPrefix + "log"] || "[]") }),
    loans: checkoutItems_(records, prefix).filter(thing => thing.linked).flatMap(thing => checkoutOut_(thing.loans)
      .map(({ id, who, person: holder, count, day, from }) => ({ item: thing.id, id, who, person: holder, count, day, from })))
  });
  if (signingIn || action === "list") {
    // Moves items from before there were slots, if the owner hasn't opened Home Inventory since.
    if (signingIn && inventoryOldItems_(PropertiesService.getScriptProperties().getProperties(), email).length) inventoryRequest_(claims, "inventory-list");
    return show();
  }
  if (person.limited && ["stock", "new", "manage"].includes(action)) {
    throw new Error("You can check things out and in, but not use Inventory Control. Ask the person who set this up.");
  }
  // The rest of what the Home Inventory website can do.
  if (action === "manage") {
    const { what, value: sent } = value;
    if (!["save", "delete", "place-save", "place-delete", "audit"].includes(what) || !sent || typeof sent !== "object") throw new Error("Choose what to do.");
    // Links to the owner's Files and Home & Errands can't be set here, and saving keeps the ones there are.
    const { file, maintenanceId, count, slot, ...rest } = sent;
    if (what === "save" && !sent.revision) throw new Error("This item was deleted. Start again.");
    inventoryRequest_(claims, "inventory-" + what, what === "save" ? rest : sent, person.name);
    return show();
  }
  if (action === "stock" || action === "new") {
    const { op, id, count, from, to, title, barcode } = value;
    if (action === "stock") inventoryRequest_(claims, "inventory-stock", { op, id, count, from, to }, person.name);
    else inventoryRequest_(claims, "inventory-save", { id, title, barcodes: barcode ? [barcode] : [], count: inventoryCount_(count, 1), slot: to }, person.name);
    return show();
  }
  if (action !== "out" && action !== "in") throw new Error("Choose what to do.");

  if (!scheduleId_(value.op)) throw new Error("Choose a valid change.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = cloud.getProperties(prefix, stockPrefix);
    const log = JSON.parse(records[stockPrefix + "log"] || "[]");
    // Trying again after a lost answer must not count things twice.
    if (log.some(entry => entry.op === value.op)) return show(records);
    const places = JSON.parse(records[stockPrefix + "places"] || '{"rooms":[]}');
    const item = inventoryItems_(records, email).find(other => other.id === value.id);
    if (!item) throw new Error("This item was deleted. Start again.");
    const key = prefix + item.id;
    const saved = JSON.parse(records[key] || "null");
    // Something typed into Checkout never has the id of an inventory item, unless that item was linked before.
    const thing = { id: item.id, notes: "", loans: [], ...saved, title: item.title.slice(0, 80), linked: true };
    const count = checkoutCount_(value.count);
    const today = planningDay_();
    const place = id => {
      if (typeof id !== "string" || !inventorySlotName_(places, id)) throw new Error("This slot was deleted. Start again.");
      return inventorySlotName_(places, id);
    };
    let entry;
    if (action === "out") {
      const holder = people.find(other => other.id === value.to);
      if (!holder) throw new Error("Choose who is taking it.");
      const from = place(value.from);
      inventoryTake_(item, value.from, count);
      if (!saved && checkoutItems_(records, prefix).length >= CHECKOUT_ITEM_LIMIT) throw new Error("Checkout is full. Tell the person who set this up.");
      if (checkoutOut_(thing.loans).length >= CHECKOUT_OUT_LIMIT) throw new Error("This is already checked out to " + CHECKOUT_OUT_LIMIT + " people.");
      thing.loans = [{ id: value.op, who: holder.name, person: holder.id, count, day: today, from: value.from, ...(holder !== person && { by: person.name }) }, ...thing.loans];
      entry = { kind: "out", who: holder.name, from };
    } else {
      const loan = checkoutOut_(thing.loans).find(other => other.id === value.loan);
      if (!loan) throw new Error("This was already checked in. Start again.");
      if (count > loan.count) throw new Error("Only " + loan.count + (loan.count === 1 ? " is" : " are") + " checked out to " + loan.who + ".");
      const to = place(value.to);
      inventoryPut_(item, value.to, count);
      // A loan saved with tomorrow's date, from another time zone, can't come back before it.
      const back = { ...loan, count, returned: loan.day > today ? loan.day : today, from: value.to };
      const rest = thing.loans.filter(other => other !== loan);
      // The rest stays checked out, and what came back gets its own line.
      thing.loans = count === loan.count ? [back, ...rest] : [{ ...loan, count: loan.count - count }, { ...back, id: value.op }, ...rest];
      entry = { kind: "in", who: loan.who, to };
    }
    const out = checkoutOut_(thing.loans);
    thing.count = inventoryTotal_(item) + out.reduce((sum, loan) => sum + loan.count, 0);
    thing.loans = [...out, ...thing.loans.filter(loan => loan.returned)
      .sort((a, b) => b.returned.localeCompare(a.returned)).slice(0, CHECKOUT_HISTORY_LIMIT)];
    thing.revision = Utilities.getUuid();
    const set = {
      [key]: JSON.stringify(thing),
      [stockPrefix + "item." + item.id]: JSON.stringify(item),
      [stockPrefix + "log"]: JSON.stringify([{ op: value.op, at: new Date().toISOString(), item: item.id, title: item.title, count, ...entry, by: person.name }, ...log].slice(0, INVENTORY_LOG_LIMIT))
    };
    const next = { ...records, ...set };
    const size = (values, start) => inventorySize_(Object.fromEntries(Object.entries(values).filter(([name]) => name.startsWith(start))));
    // Bringing things back always works, even when the storage is full.
    if (action === "out" && (size(next, prefix) > CHECKOUT_PERSON_LIMIT || size(next, stockPrefix) > INVENTORY_PERSON_LIMIT)) {
      throw new Error("Checkout is full. Tell the person who set this up.");
    }
    cloud.setProperties(set);
    return show(next);
  } finally {
    lock.releaseLock();
  }
}
