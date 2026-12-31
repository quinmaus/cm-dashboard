// Checkout at checkout.charlesmaus.com: things a person lends out, who has them and when they're due back.
// It has nothing to do with payments. Each thing is one record in the shared storage service, together with
// its loans, all under one prefix per person. One more record has the people with a user number and a PIN,
// who use an inventory station (Station.js).
// A thing with `linked` is the Home Inventory item with the same id. Its loans remember the slot they came
// out of (`from`), and lending and returning change the counts there.
const CHECKOUT_PERSON_LIMIT = 200000;
const CHECKOUT_ITEM_LIMIT = 300;
const CHECKOUT_OUT_LIMIT = 50;
// Older returned loans of the same thing are forgotten.
const CHECKOUT_HISTORY_LIMIT = 30;
// Today shows loans that are due back this soon.
const CHECKOUT_SOON_DAYS = 4;
const CHECKOUT_PEOPLE_LIMIT = 200;

function checkoutPrefix_(email) {
  return "checkout." + emailDigest_(email.toLowerCase()) + ".";
}

function checkoutCount_(value) {
  if (!Number.isInteger(value) || value < 1 || value > 1000) throw new Error("Enter how many, from 1 to 1,000.");
  return value;
}

function checkoutItems_(records, prefix) {
  return Object.entries(records).filter(([key]) => key.startsWith(prefix) && key !== prefix + "people").map(([, json]) => JSON.parse(json))
    .sort((a, b) => a.title.localeCompare(b.title));
}

const checkoutSameName_ = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const checkoutOut_ = loans => loans.filter(loan => !loan.returned);

function checkoutLoan_(value) {
  const loan = { id: value.id, who: scheduleText_(value.who, 80), count: checkoutCount_(value.count), day: everydayDate_(value.day) };
  const latest = planningShift_(planningDay_(), 1);
  if (loan.day > latest) throw new Error("Choose a lending date that isn't in the future.");
  const contact = calendarText_(value.contact || "", 120);
  const notes = calendarText_(value.notes || "", 300);
  if (contact) loan.contact = contact;
  if (value.due) loan.due = everydayDate_(value.due);
  if (loan.due && loan.due < loan.day) throw new Error("The due date is before the day you lent it.");
  if (notes) loan.notes = notes;
  if (value.returned) loan.returned = everydayDate_(value.returned);
  if (loan.returned && (loan.returned < loan.day || loan.returned > latest)) {
    throw new Error("Choose a return date from the day you lent it until today.");
  }
  return loan;
}

const checkoutPeople_ = (records, prefix) => JSON.parse(records[prefix + "people"] || "[]");

// Only this backend has the secret, so the few possible PINs can't be tried against what is saved.
function checkoutPin_(email, id, pin) {
  const secret = PropertiesService.getScriptProperties().getProperty("session.secret");
  if (!secret) throw new Error("Sign in again.");
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature("checkout-pin." + emailDigest_(email.toLowerCase()) + "." + id + "." + pin, secret));
}

function checkoutPersonSave_(email, people, value) {
  const { id, number, pin } = value;
  if (!scheduleId_(id)) throw new Error("Choose a valid person.");
  if (typeof number !== "string" || !/^\d{1,10}$/.test(number)) throw new Error("Use 1 to 10 digits for the user number.");
  const name = scheduleText_(value.name, 80);
  const before = people.find(person => person.id === id);
  if (people.some(person => person.id !== id && person.number === number)) throw new Error("Someone else already has the user number " + number + ".");
  if (!before && people.length >= CHECKOUT_PEOPLE_LIMIT) throw new Error("You can have up to " + CHECKOUT_PEOPLE_LIMIT + " people.");
  if ((pin || !before) && !/^\d{4,8}$/.test(pin || "")) throw new Error("Use 4 to 8 digits for the PIN.");
  // Someone `limited` can check things out and in at the station, but can't use Inventory Control.
  const limited = typeof value.limited === "boolean" ? value.limited : before?.limited === true;
  // With `view` too, they only see what they have. Someone with Inventory Control checks things out and in for them.
  const view = limited && (typeof value.view === "boolean" ? value.view : before?.view === true);
  const person = { id, number, name, pin: pin ? checkoutPin_(email, id, pin) : before.pin, ...(value.off === true && { off: true }), ...(limited && { limited }), ...(view && { view }) };
  return [...people.filter(other => other !== before), person];
}

// Changes the counts in Home Inventory to match a change in a thing's loans, and returns lines for the history.
function checkoutMoveStock_(stock, places, before, after) {
  const open = (loans, id) => loans.find(loan => loan.id === id && !loan.returned);
  const slot = id => inventorySlotName_(places, id) ? id : "";
  const lines = [];
  for (const id of new Set([...before, ...after].map(loan => loan.id))) {
    const was = open(before, id), now = open(after, id);
    const count = (now?.count || 0) - (was?.count || 0);
    if (count > 0) inventoryTake_(stock, slot(now.from), count);
    if (count < 0) inventoryPut_(stock, slot(was.from), -count);
    const { who, from } = now || was || {};
    if (count) lines.push({ kind: count > 0 ? "out" : "in", item: stock.id, title: stock.title, count: Math.abs(count), who,
      [count > 0 ? "from" : "to"]: inventorySlotName_(places, slot(from)) });
  }
  return lines;
}

// Whether this request repeats one that was already saved, so trying again after a lost answer is safe.
const checkoutSame_ = (saved, next) => Object.keys({ ...saved, ...next })
  .every(key => key === "revision" || JSON.stringify(saved[key]) === JSON.stringify(next[key]));

function checkoutRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Checkout is unavailable.");
  checklistSession_(claims, action);
  platformAccess_(claims.email, "checkout", claims);
  value = value || {};
  const prefix = checkoutPrefix_(claims.email);
  const cloud = cloudStore_();
  const today = planningDay_();
  if (action === "checkout-due") {
    const until = planningShift_(today, CHECKOUT_SOON_DAYS);
    return { today, items: checkoutItems_(cloud.getProperties(prefix), prefix).flatMap(item => checkoutOut_(item.loans)
      .filter(loan => loan.due && loan.due <= until)
      .map(loan => ({ id: loan.id, title: item.title, who: loan.who, day: loan.due, overdue: loan.due < today }))) };
  }
  const stockPrefix = inventoryPrefix_(claims.email);
  const withStock = platformCanUse_(claims.email, "inventory", claims);
  const read = () => cloud.getProperties(prefix, ...(withStock ? [stockPrefix] : []));
  const people = records => checkoutPeople_(records, prefix).map(({ id, number, name, off, limited, view }) => ({ id, number, name, off: off === true, limited: limited === true, view: view === true }))
    .sort((a, b) => a.number.length - b.number.length || a.number.localeCompare(b.number));
  // A linked thing always has the name and the count that Home Inventory has now.
  const result = records => {
    const stock = inventoryItems_(records, claims.email);
    const places = JSON.parse(records[stockPrefix + "places"] || '{"rooms":[]}');
    const slots = inventorySlots_(places);
    return { today, people: people(records), items: checkoutItems_(records, prefix).map(item => {
      const own = item.linked && stock.find(other => other.id === item.id);
      return own ? { ...item, title: own.title.slice(0, 80), count: inventoryTotal_(own) + checkoutOut_(item.loans).reduce((sum, loan) => sum + loan.count, 0) } : { ...item, linked: false };
    }), stock: stock.filter(item => inventoryTotal_(item) > 0).map(item => ({ id: item.id, title: item.title.slice(0, 80), kept: inventoryKept_(records, claims.email, item), places: [
      ...slots.filter(({ slot }) => item.slots[slot.id]).map(({ slot, name }) => ({ id: slot.id, name, count: item.slots[slot.id] })),
      ...(item.loose ? [{ id: "", name: "Not in a slot", count: item.loose }] : [])] })) };
  };
  if (action === "checkout-list") {
    // Names from Home Inventory, so things listed there don't need typing again.
    const records = read();
    return { ...result(records), inventory: withStock ? inventoryTitles_(records, claims.email) : [] };
  }
  if (!["checkout-save", "checkout-delete", "checkout-loan-save", "checkout-loan-delete", "checkout-person-save", "checkout-person-delete"].includes(action)) {
    throw new Error("Invalid Checkout action.");
  }
  if (action.startsWith("checkout-person-")) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const records = read(), before = checkoutPeople_(records, prefix);
      const after = action === "checkout-person-save" ? checkoutPersonSave_(claims.email, before, value) : before.filter(person => person.id !== value.id);
      cloud.setProperty(prefix + "people", JSON.stringify(after));
      return result({ ...records, [prefix + "people"]: JSON.stringify(after) });
    } finally {
      lock.releaseLock();
    }
  }
  const forLoan = action.startsWith("checkout-loan-");
  const itemId = forLoan ? value.itemId : value.id;
  if (!scheduleId_(itemId) || !scheduleId_(value.id)) throw new Error("Choose a valid item.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = read();
    const key = prefix + itemId;
    const item = JSON.parse(records[key] || "null");
    const stock = inventoryItems_(records, claims.email).find(other => other.id === itemId);
    const places = JSON.parse(records[stockPrefix + "places"] || '{"rooms":[]}');
    const list = () => result(records);
    // Saves this thing and the counts in Home Inventory in one step. Without `json` the thing is deleted.
    const save = (json, linked, before, after) => {
      const set = json ? { [key]: json } : {};
      const lines = linked && stock ? checkoutMoveStock_(stock, places, before, after) : [];
      if (lines.length) {
        const log = JSON.parse(records[stockPrefix + "log"] || "[]"), at = new Date().toISOString();
        set[stockPrefix + "item." + stock.id] = JSON.stringify(stock);
        set[stockPrefix + "log"] = JSON.stringify([...lines.map(line => ({ at, ...line })), ...log].slice(0, INVENTORY_LOG_LIMIT));
      }
      cloud.update({ set, remove: json ? [] : [key] });
      Object.assign(records, set);
      if (!json) delete records[key];
      return list();
    };
    const changed = () => new Error("This changed on another device. Reload the page, then try again.");
    const stale = (item?.revision || null) !== (value.revision || null);
    const write = next => {
      const json = JSON.stringify({ ...next, revision: Utilities.getUuid() });
      const size = Object.entries({ ...records, [key]: json }).filter(([name]) => name.startsWith(prefix)).reduce((sum, [name, text]) => sum + name.length + text.length, 0);
      if (size > CHECKOUT_PERSON_LIMIT && json.length > (records[key] || "").length) {
        throw new Error("Checkout is full. Delete things you no longer lend.");
      }
      return save(json, next.linked, item?.loans || [], next.loans);
    };
    if (action === "checkout-delete") {
      if (!item) return list();
      if (stale) throw changed();
      return save(null, item.linked, item.loans, []);
    }
    if (!item && checkoutItems_(records, prefix).length >= CHECKOUT_ITEM_LIMIT) {
      throw new Error("You can keep up to " + CHECKOUT_ITEM_LIMIT + " things. Delete one to make room.");
    }
    if (action === "checkout-save") {
      const loans = item?.loans || [];
      const linked = item?.linked && stock;
      const next = { id: itemId, title: linked ? item.title : scheduleText_(value.title, 80), count: linked ? item.count : checkoutCount_(value.count),
        notes: calendarText_(value.notes || "", 600), loans, ...(item?.linked && { linked: true }) };
      if (stale) {
        if (item && checkoutSame_(item, next)) return list();
        throw changed();
      }
      const out = checkoutOut_(loans).reduce((sum, loan) => sum + loan.count, 0);
      if (!linked && next.count < out) throw new Error(out + " of these are lent out, so you have at least " + out + ".");
      return write(next);
    }
    const saved = item?.loans.find(loan => loan.id === value.id);
    if (action === "checkout-loan-delete") {
      if (!saved) return list();
      if (stale) throw changed();
      return write({ ...item, loans: item.loans.filter(loan => loan !== saved) });
    }
    const loan = checkoutLoan_(value);
    for (const name of ["person", "by", "from"]) if (saved?.[name] !== undefined) loan[name] = saved[name];
    if (saved && saved.who !== loan.who) delete loan.person;
    if (!loan.person) {
      const known = checkoutPeople_(records, prefix).filter(person => checkoutSameName_(person.name, loan.who));
      if (known.length === 1) loan.person = known[0].id;
    }
    if (stock && !saved && !loan.returned && inventoryKept_(records, claims.email, stock)) {
      throw new Error(stock.category + " can’t be checked out. You can change that in Home Inventory, under Checkout rules.");
    }
    // A new thing that is in Home Inventory is linked to it, and leaves the slot that was chosen, or the fullest one.
    const linked = Boolean(stock) && (item ? item.linked === true : true);
    if (linked && loan.from === undefined) {
      const fullest = [...Object.entries(stock.slots), ["", stock.loose]].sort(([, a], [, b]) => b - a)[0][0];
      loan.from = typeof value.from === "string" && inventorySlotName_(places, value.from) ? value.from : fullest;
    }
    if (stale) {
      if (saved && checkoutSame_(saved, loan)) return list();
      throw changed();
    }
    // Lending something new adds it to the list.
    const target = item || { id: itemId, title: linked ? stock.title.slice(0, 80) : scheduleText_(value.title, 80), count: loan.count, notes: "", loans: [], ...(linked && { linked: true }) };
    if (linked) target.count = inventoryTotal_(stock) + checkoutOut_(target.loans).reduce((sum, other) => sum + other.count, 0);
    const others = target.loans.filter(other => other.id !== loan.id);
    const out = checkoutOut_(others);
    if (!loan.returned) {
      const here = target.count - out.reduce((sum, other) => sum + other.count, 0);
      if (here < 1) throw new Error(target.title + " is already lent out.");
      if (loan.count > here) throw new Error("Only " + here + " of these " + (here === 1 ? "is" : "are") + " here to lend.");
      if (out.length >= CHECKOUT_OUT_LIMIT) throw new Error("One thing can be lent to up to " + CHECKOUT_OUT_LIMIT + " people at a time.");
    }
    const returned = [...others, loan].filter(other => other.returned)
      .sort((a, b) => b.returned.localeCompare(a.returned)).slice(0, CHECKOUT_HISTORY_LIMIT);
    return write({ ...target, loans: [...out, ...(loan.returned ? [] : [loan]), ...returned] });
  } finally {
    lock.releaseLock();
  }
}
