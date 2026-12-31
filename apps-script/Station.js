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
  let everyone = checkoutPeople_({ [prefix + "people"]: cloud.getProperty(prefix + "people") }, prefix);
  let people = everyone.filter(person => !person.off);
  let person = signingIn ? people.find(other => other.number === value.number) : people.find(other => other.id === value.person);
  if (signingIn && (typeof value.pin !== "string" || !person || checkoutPin_(email, person.id, value.pin) !== person.pin)) {
    return { wrong: true };
  }
  if (!person) return { ended: true };

  // Someone who only sees what they have gets nothing about the rest of the inventory or the other people.
  const own = records => {
    const stock = inventoryItems_(records, email);
    return { person: { id: person.id, name: person.name, number: person.number, control: false, view: true }, people: [], items: [], places: { rooms: [] }, loans: [],
      mine: checkoutItems_(records, prefix).flatMap(thing => checkoutOut_(thing.loans)
        .filter(loan => loan.person ? loan.person === person.id : checkoutSameName_(loan.who, person.name))
        .map(({ count, day, due }) => ({ title: (thing.linked && stock.find(item => item.id === thing.id)?.title) || thing.title, count, day, due })))
        .sort((a, b) => b.day.localeCompare(a.day)) };
  };
  // What the station shows. Receipts and maintenance records stay with the owner.
  const show = (records = cloud.getProperties(prefix, stockPrefix)) => person.view ? own(records) : ({
    person: { id: person.id, name: person.name, number: person.number, control: !person.limited },
    people: people.map(({ id, name, number, view }) => ({ id, name, number, ...(view && { view }) })),
    // Only people with Inventory Control get what they need to look after the items.
    items: inventoryItems_(records, email).map(({ id, title, category, barcodes, loose, slots, notes, location, revision }) =>
      ({ id, title, category, barcodes, loose, slots, ...(inventoryKept_(records, email, { category }) && { kept: true }), ...(!person.limited && { notes, location, revision }) }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    places: JSON.parse(records[stockPrefix + "places"] || '{"rooms":[]}'),
    ...(!person.limited && { log: JSON.parse(records[stockPrefix + "log"] || "[]"),
      team: everyone.map(({ id, name, number, off, limited, view }) => ({ id, name, number, off: off === true, limited: limited === true, view: view === true })) }),
    loans: checkoutItems_(records, prefix).filter(thing => thing.linked).flatMap(thing => checkoutOut_(thing.loans)
      .map(({ id, who, person: holder, count, day, from }) => ({ item: thing.id, id, who, person: holder, count, day, from })))
  });
  if (signingIn || action === "list") {
    // Moves items from before there were slots, if the owner hasn't opened Home Inventory since.
    if (signingIn && inventoryOldItems_(PropertiesService.getScriptProperties().getProperties(), email).length) inventoryRequest_(claims, "inventory-list");
    return show();
  }
  if (person.limited && ["stock", "new", "manage", "person"].includes(action)) {
    throw new Error("You can check things out and in, but not use Inventory Control. Ask the person who set this up.");
  }
  if (person.view && (action === "out" || action === "in")) {
    throw new Error("Someone with Inventory Control checks things out and in for you.");
  }
  // "me" changes someone's own number or PIN. "person" is for people with Inventory Control, who can change everyone.
  if (action === "me" || action === "person") {
    const { what, value: sent } = value;
    if (!sent || typeof sent !== "object" || (action === "person" && !["add", "save", "delete"].includes(what))) throw new Error("Choose what to do.");
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const records = cloud.getProperties(prefix, stockPrefix);
      everyone = checkoutPeople_(records, prefix);
      // Someone may have changed what this person can do just now.
      const self = everyone.find(other => other.id === person.id && !other.off);
      if (!self) return { ended: true };
      if (action === "person" && self.limited) throw new Error("You can’t change other people anymore. Ask the person who set this up.");
      const id = action === "me" ? self.id : sent.id;
      const before = everyone.find(other => other.id === id);
      const lines = [];
      let after = everyone;
      if (action === "me") {
        // The Worker counts wrong answers here, as it does for signing in. If the first answer got lost, the new PIN is already the current one.
        const is = pin => typeof pin === "string" && checkoutPin_(email, id, pin) === self.pin;
        if (!is(sent.current) && !(sent.pin && sent.number === self.number && is(sent.pin))) return { wrong: true };
        after = checkoutPersonSave_(email, everyone, { id, name: self.name, number: sent.number, pin: sent.pin });
      } else if (what === "delete") {
        after = everyone.filter(other => other !== before);
        if (before) lines.push("Deleted the person " + before.name);
      } else {
        if (!before && what === "save") throw new Error("This person was deleted.");
        // Only what was changed is sent, so nothing that someone else changed meanwhile is put back.
        const { name, number, off, limited, view } = { ...before, ...sent };
        after = checkoutPersonSave_(email, everyone, { id, name, number, pin: sent.pin, off: off === true, limited: before || typeof limited === "boolean" ? limited === true : true, view: view === true });
      }
      const next = after.find(other => other.id === id);
      if (next && !before) lines.push("Added the person " + next.name + (next.limited ? "" : ", with Inventory Control"));
      if (next && before) {
        if (next.name !== before.name) lines.push("Renamed the person " + before.name + " to " + next.name);
        if (next.number !== before.number) lines.push("Changed " + next.name + "’s user number to " + next.number);
        if (next.pin !== before.pin) lines.push("Changed " + next.name + "’s PIN");
        if (next.limited !== before.limited || next.view !== before.view) {
          lines.push(next.name + (next.view ? " can now only see their own things" : next.limited ? " can now only check out and in" : " can now use Inventory Control"));
        }
        if (next.off !== before.off) lines.push((next.off ? "Turned off " : "Turned on ") + next.name);
      }
      if (lines.length) {
        if (action === "person" && !after.some(other => !other.off && !other.limited)) throw new Error("Someone has to keep Inventory Control. Give it to someone else first.");
        const at = new Date().toISOString();
        const set = { [prefix + "people"]: JSON.stringify(after), [stockPrefix + "log"]: JSON.stringify([
          ...lines.map(title => ({ at, kind: "change", title, by: self.name })), ...JSON.parse(records[stockPrefix + "log"] || "[]")].slice(0, INVENTORY_LOG_LIMIT)) };
        cloud.setProperties(set);
        Object.assign(records, set);
      }
      everyone = after;
      people = everyone.filter(other => !other.off);
      person = people.find(other => other.id === person.id);
      return person ? show(records) : { ended: true };
    } finally {
      lock.releaseLock();
    }
  }
  // The rest of what the Home Inventory website can do.
  if (action === "manage") {
    const { what, value: sent } = value;
    if (!["save", "delete", "place-save", "place-delete", "audit"].includes(what) || !sent || typeof sent !== "object") throw new Error("Choose what to do.");
    // Links to the owner's Files and Home & Errands can't be set here, and saving keeps the ones there are.
    const { file, maintenanceId, count, slot, ...rest } = sent;
    if (what === "save" && !sent.revision) throw new Error("This item was deleted. Start again.");
    if (what === "save") {
      // Only the owner decides what can't be checked out, so another category can't be used to get around it.
      const records = cloud.getProperties(stockPrefix), before = inventoryItems_(records, email).find(other => other.id === sent.id);
      if (before && inventoryKept_(records, email, before) && !inventoryKept_(records, email, { category: String(sent.category || "") })) {
        throw new Error("Things in " + before.category + " can’t be checked out, so only the owner can change this category, in Home Inventory.");
      }
    }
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
      if (inventoryKept_(records, email, item)) throw new Error(item.title + " can’t be checked out.");
      const holder = people.find(other => other.id === value.to);
      if (!holder) throw new Error("Choose who is taking it.");
      if (holder.view && person.limited) throw new Error("Only someone with Inventory Control can check things out to " + holder.name + ".");
      const from = place(value.from);
      inventoryTake_(item, value.from, count);
      if (!saved && checkoutItems_(records, prefix).length >= CHECKOUT_ITEM_LIMIT) throw new Error("Checkout is full. Tell the person who set this up.");
      if (checkoutOut_(thing.loans).length >= CHECKOUT_OUT_LIMIT) throw new Error("This is already checked out to " + CHECKOUT_OUT_LIMIT + " people.");
      thing.loans = [{ id: value.op, who: holder.name, person: holder.id, count, day: today, from: value.from, ...(holder !== person && { by: person.name }) }, ...thing.loans];
      entry = { kind: "out", who: holder.name, from };
    } else {
      const loan = checkoutOut_(thing.loans).find(other => other.id === value.loan);
      if (!loan) throw new Error("This was already checked in. Start again.");
      if (person.limited && everyone.some(other => other.id === loan.person && other.view)) {
        throw new Error("Only someone with Inventory Control can check things in for " + loan.who + ".");
      }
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
