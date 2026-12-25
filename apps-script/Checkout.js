// Checkout at checkout.charlesmaus.com: things a person lends out, who has them and when they're due back.
// It has nothing to do with payments. Each thing is one record in the shared storage service, together with
// its loans, all under one prefix per person.
const CHECKOUT_PERSON_LIMIT = 200000;
const CHECKOUT_ITEM_LIMIT = 300;
const CHECKOUT_OUT_LIMIT = 50;
// Older returned loans of the same thing are forgotten.
const CHECKOUT_HISTORY_LIMIT = 30;
// Today shows loans that are due back this soon.
const CHECKOUT_SOON_DAYS = 4;

function checkoutPrefix_(email) {
  return "checkout." + emailDigest_(email.toLowerCase()) + ".";
}

function checkoutCount_(value) {
  if (!Number.isInteger(value) || value < 1 || value > 1000) throw new Error("Enter how many, from 1 to 1,000.");
  return value;
}

function checkoutItems_(records, prefix) {
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json))
    .sort((a, b) => a.title.localeCompare(b.title));
}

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
  if (action === "checkout-list") {
    // Names from Home Inventory, so things listed there don't need typing again.
    const inventory = platformCanUse_(claims.email, "inventory", claims)
      ? inventoryItems_(PropertiesService.getScriptProperties().getProperties(), claims.email).map(item => item.title) : [];
    return { today, items: checkoutItems_(cloud.getProperties(prefix), prefix), inventory };
  }
  if (!["checkout-save", "checkout-delete", "checkout-loan-save", "checkout-loan-delete"].includes(action)) {
    throw new Error("Invalid Checkout action.");
  }
  const forLoan = action.startsWith("checkout-loan-");
  const itemId = forLoan ? value.itemId : value.id;
  if (!scheduleId_(itemId) || !scheduleId_(value.id)) throw new Error("Choose a valid item.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = cloud.getProperties(prefix);
    const key = prefix + itemId;
    const item = JSON.parse(records[key] || "null");
    const list = () => ({ today, items: checkoutItems_(records, prefix) });
    const changed = () => new Error("This changed on another device. Reload the page, then try again.");
    const stale = (item?.revision || null) !== (value.revision || null);
    const write = next => {
      const json = JSON.stringify({ ...next, revision: Utilities.getUuid() });
      const size = Object.entries({ ...records, [key]: json }).reduce((sum, [name, text]) => sum + name.length + text.length, 0);
      if (size > CHECKOUT_PERSON_LIMIT && json.length > (records[key] || "").length) {
        throw new Error("Checkout is full. Delete things you no longer lend.");
      }
      cloud.setProperty(key, json);
      records[key] = json;
      return list();
    };
    if (action === "checkout-delete") {
      if (!item) return list();
      if (stale) throw changed();
      cloud.deleteProperty(key);
      delete records[key];
      return list();
    }
    if (!item && Object.keys(records).length >= CHECKOUT_ITEM_LIMIT) {
      throw new Error("You can keep up to " + CHECKOUT_ITEM_LIMIT + " things. Delete one to make room.");
    }
    if (action === "checkout-save") {
      const loans = item?.loans || [];
      const next = { id: itemId, title: scheduleText_(value.title, 80), count: checkoutCount_(value.count),
        notes: calendarText_(value.notes || "", 600), loans };
      if (stale) {
        if (item && checkoutSame_(item, next)) return list();
        throw changed();
      }
      const out = checkoutOut_(loans).reduce((sum, loan) => sum + loan.count, 0);
      if (next.count < out) throw new Error(out + " of these are lent out, so you have at least " + out + ".");
      return write(next);
    }
    const saved = item?.loans.find(loan => loan.id === value.id);
    if (action === "checkout-loan-delete") {
      if (!saved) return list();
      if (stale) throw changed();
      return write({ ...item, loans: item.loans.filter(loan => loan !== saved) });
    }
    const loan = checkoutLoan_(value);
    if (stale) {
      if (saved && checkoutSame_(saved, loan)) return list();
      throw changed();
    }
    // Lending something new adds it to the list.
    const target = item || { id: itemId, title: scheduleText_(value.title, 80), count: loan.count, notes: "", loans: [] };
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
