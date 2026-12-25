// Car care at cars.charlesmaus.com. Each car is one record that also holds its reminders, and its gas and
// service log is stored by month. Both are in the shared storage service, one person's under one prefix.
// Costs added to Money are in Script Properties, which hold about 500 KB for all of CM Apps.
const CAR_PERSON_LIMIT = 200000;
const CAR_MONEY_LIMIT = 400000;
const CAR_LIMIT = 10;
const CAR_REMINDER_LIMIT = 20;
// A reminder is due soon when it is this close.
const CAR_SOON_DAYS = 14;
const CAR_SOON_MILES = 300;

function carPrefix_(email) {
  return "cars." + emailDigest_(email.toLowerCase()) + ".";
}

function carLogKey_(prefix, carId, day) {
  return prefix + carId + "." + day.slice(0, 7);
}

function carNumber_(value, min, max, message) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(message);
  return value;
}

const carMiles_ = value => carNumber_(value, 0, 2000000, "Enter the mileage as a whole number.");

// Months end on their last day: a month after January 31 is February 28 or 29.
function carMonths_(day, count) {
  const shifted = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  shifted.setUTCMonth(shifted.getUTCMonth() + count);
  const month = shifted.toISOString().slice(0, 7);
  shifted.setUTCMonth(shifted.getUTCMonth() + 1, 0);
  return month + "-" + String(Math.min(Number(day.slice(8)), shifted.getUTCDate())).padStart(2, "0");
}

function carRead_(records, prefix) {
  const cars = [];
  const logs = {};
  for (const [key, json] of Object.entries(records)) {
    if (!key.startsWith(prefix)) continue;
    const [id, month] = key.slice(prefix.length).split(".");
    if (month) logs[id] = [...(logs[id] || []), ...JSON.parse(json)];
    else cars.push(JSON.parse(json));
  }
  return cars.sort((a, b) => a.title.localeCompare(b.title)).map(car => ({ car, log: (logs[car.id] || [])
    .sort((a, b) => b.day.localeCompare(a.day) || b.miles - a.miles) }));
}

const carCurrentMiles_ = (car, log) => Math.max(car.miles, ...log.map(entry => entry.miles));

// Miles a day over the past year, or 0 until two weeks of mileage are known.
function carRate_(car, log, today) {
  const from = planningShift_(today, -365);
  const points = [{ day: car.startDay, miles: car.startMiles }, { day: car.milesDay, miles: car.miles }, ...log]
    .filter(point => point.day >= from && point.day <= today).sort((a, b) => a.day.localeCompare(b.day) || a.miles - b.miles);
  if (points.length < 2) return 0;
  const [first, last] = [points[0], points[points.length - 1]];
  const days = (Date.parse(last.day) - Date.parse(first.day)) / 86400000;
  return days >= 14 && last.miles > first.miles ? (last.miles - first.miles) / days : 0;
}

// Adds what each reminder is waiting for: the days or miles left, whichever comes first.
function carView_({ car, log }, today) {
  const miles = carCurrentMiles_(car, log);
  const rate = carRate_(car, log, today);
  const reminders = car.reminders.map(reminder => {
    const left = reminder.at ? reminder.at - miles : null;
    const guess = left === null ? "" : left <= 0 ? today : rate ? planningShift_(today, Math.min(Math.ceil(left / rate), 3650)) : "";
    const due = [reminder.day, guess].filter(Boolean).sort()[0] || "";
    const overdue = Boolean(reminder.day && reminder.day < today) || (left !== null && left < 0);
    const soon = overdue || Boolean(due && due <= planningShift_(today, CAR_SOON_DAYS)) || (left !== null && left <= CAR_SOON_MILES);
    return { ...reminder, left, due, overdue, soon, estimated: Boolean(due && due !== reminder.day && left > 0) };
  }).sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.soon) - Number(a.soon) ||
    (a.due || "9999").localeCompare(b.due || "9999"));
  return { ...car, miles, rate: Math.round(rate * 365), reminders, log };
}

function carReminder_(value, previous) {
  const every = carNumber_(value.every, 0, 500000, "Enter how many miles go by between services.");
  const months = carNumber_(value.months, 0, 240, "Enter how many months go by between services.");
  const day = value.day ? everydayDate_(value.day) : "";
  const at = carMiles_(value.at || 0);
  if (!day && !at) throw new Error("Enter the date or the mileage when this is due next.");
  if ((every && !at) || (months && !day)) throw new Error("Enter when this is due next, for both the miles and the months you chose.");
  return { id: value.id, title: scheduleText_(value.title, 60), every, months, day, at,
    fixed: value.fixed === true, last: previous?.last || "" };
}

function carEntry_(value, car) {
  const { gallons = 0, fill = "full", done = [] } = value;
  const entry = { id: value.id, day: everydayDate_(value.day), miles: carMiles_(value.miles),
    cents: carNumber_(value.cents, 0, 10000000, "Enter a valid cost in US dollars.") };
  if (entry.day > planningShift_(planningDay_(), 1)) throw new Error("Choose a date that isn't in the future.");
  const place = calendarText_(value.place || "", 60);
  const notes = calendarText_(value.notes || "", 200);
  if (place) entry.place = place;
  if (notes) entry.notes = notes;
  if (value.kind === "gas") {
    // Thousandths of a gallon, as pumps show them.
    entry.gallons = carNumber_(gallons, 1, 1000000, "Enter how many gallons you bought.");
    if (!["full", "part", "missed"].includes(fill)) throw new Error("Choose how full the tank is.");
    if (fill !== "full") entry.fill = fill;
  } else if (value.kind === "service") {
    entry.title = scheduleText_(value.title, 60);
    if (!Array.isArray(done) || new Set(done).size !== done.length) throw new Error("Choose reminders for this car.");
    // A reminder deleted on another device is left out.
    const known = done.filter(id => car.reminders.some(reminder => reminder.id === id));
    if (known.length) entry.done = known;
  } else throw new Error("Choose gas or service.");
  return entry;
}

// Moves each reminder that this service took care of to its next date and mileage.
// Returns whether any changed.
function carComplete_(car, entry, previous) {
  let changed = false;
  car.reminders = car.reminders.filter(reminder => {
    if (!entry.done?.includes(reminder.id) || entry.day < reminder.last) return true;
    const again = previous?.done?.includes(reminder.id);
    // Editing the same service corrects dates counted from it, but must not skip a fixed date.
    if (again && previous.day === entry.day && previous.miles === entry.miles) return true;
    changed = true;
    if (!reminder.every && !reminder.months) return false;
    if (reminder.months && !(again && reminder.fixed)) {
      if (reminder.fixed) {
        const from = reminder.day;
        for (let count = reminder.months; reminder.day <= entry.day || reminder.day === from; count += reminder.months) {
          reminder.day = carMonths_(from, count);
        }
      } else reminder.day = carMonths_(entry.day, reminder.months);
    } else if (!reminder.months) reminder.day = "";
    reminder.at = reminder.every ? entry.miles + reminder.every : 0;
    reminder.last = entry.day;
    return true;
  });
  return changed;
}

// The spending record in Money has the same id as the gas or service it came from.
function carSpending_(store, claims, car, entry, previous, wanted) {
  const key = everydayPrefix_(claims.email) + entry.id;
  if (!platformCanUse_(claims.email, "money", claims)) {
    // Without Money, its records stay as they are.
    if (previous?.money) entry.money = true;
    return {};
  }
  const current = JSON.parse(store.getProperty(key) || "null");
  if (current && current.type !== "spending") throw new Error("That entry ID is already in use.");
  if (!wanted || !entry.cents) return previous?.money && current ? { [key]: null } : {};
  entry.money = true;
  const spending = everydayItem_({ id: entry.id, type: "spending", title: ((entry.title || "Gas") + " · " + car.title).slice(0, 120),
    amount: entry.cents, day: entry.day, category: entry.gallons ? "Gas" : "Car care" }, current, claims.email, store);
  return { [key]: planningSerialize_(spending) };
}

// Saves changes to one person's cars, where null deletes a record, and updates records to match.
function carStore_(cloud, records, changes) {
  const size = values => Object.entries(values).reduce((sum, [key, text]) => sum + key.length + text.length, 0);
  const next = Object.fromEntries(Object.entries({ ...records, ...changes }).filter(([, text]) => text !== null));
  if (size(next) > CAR_PERSON_LIMIT && size(next) > size(records)) {
    throw new Error("Car care is full. Export your log, then delete some old entries.");
  }
  cloud.update({ set: Object.fromEntries(Object.entries(changes).filter(([, text]) => text !== null)),
    remove: Object.keys(changes).filter(key => changes[key] === null) });
  for (const key of Object.keys(records)) if (!(key in next)) delete records[key];
  Object.assign(records, next);
}

// Money and Car care can't be saved together, so each order below can be tried again after a failure:
// a cost is added after its log entry, and deleted before it.
function carSaveBoth_(store, cloud, records, changes, spending) {
  const [key, text] = Object.entries(spending)[0] || [];
  if (text && !store.getProperty(key)) {
    const used = Object.entries(store.getProperties()).reduce((sum, [name, value]) => sum + name.length + value.length, 0);
    if (used > CAR_MONEY_LIMIT) throw new Error("Money is out of storage. Turn off “Add the cost to Money” to save this.");
  }
  if (text === null) store.deleteProperty(key);
  carStore_(cloud, records, changes);
  if (text) store.setProperty(key, text);
}

function carRequest_(claims, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Car care is unavailable.");
  checklistSession_(claims, action);
  platformAccess_(claims.email, "cars", claims);
  const store = PropertiesService.getScriptProperties();
  const prefix = carPrefix_(claims.email);
  const today = planningDay_();
  const cloud = cloudStore_();
  let records;
  const read = () => { records = cloud.getProperties(prefix); };
  const list = () => ({ cars: carRead_(records, prefix).map(item => carView_(item, today)), today,
    money: platformCanUse_(claims.email, "money", claims) });
  if (action === "cars-list" || action === "cars-due") read();
  if (action === "cars-list") return list();
  if (action === "cars-due") {
    return { today, items: list().cars.flatMap(car => car.reminders.filter(reminder => reminder.soon)
      .map(({ id, title, due, left, overdue }) => ({ id, carId: car.id, car: car.title, title, day: due || today, left, overdue }))) };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const carId = ["cars-save", "cars-delete"].includes(action) ? value.id : value.carId;
    if (!scheduleId_(carId) || !scheduleId_(value.id)) throw new Error("Choose a valid car.");
    read();
    const all = carRead_(records, prefix);
    const { car, log = [] } = all.find(item => item.car.id === carId) || {};
    const key = prefix + carId;
    if (action === "cars-save") {
      if (!car && all.length >= CAR_LIMIT) throw new Error("You can keep up to " + CAR_LIMIT + " cars.");
      if ((car?.revision || null) !== (value.revision || null)) {
        // The same new car, sent twice.
        if (car && !value.revision) return list();
        throw new Error("This car changed. Refresh before editing.");
      }
      const miles = carMiles_(value.miles);
      const highest = log.reduce((most, entry) => entry.miles > (most?.miles ?? -1) ? entry : most, null);
      if (highest && miles < highest.miles) {
        throw new Error("Your log has " + highest.miles.toLocaleString("en-US") + " miles on " + highest.day + ". Fix that entry first.");
      }
      const next = { id: carId, title: scheduleText_(value.title, 60), plate: calendarText_(value.plate || "", 20),
        year: value.year ? carNumber_(value.year, 1900, 2100, "Enter a valid year.") : 0,
        notes: calendarText_(value.notes || "", 600),
        startDay: car?.startDay || today, startMiles: Math.min(car?.startMiles ?? miles, miles),
        miles, milesDay: car && carCurrentMiles_(car, log) === miles ? car.milesDay : today,
        reminders: car?.reminders || [], revision: Utilities.getUuid() };
      // An unchanged mileage came from the log, so it isn't a new reading.
      if (next.milesDay !== today) next.miles = car.miles;
      carStore_(cloud, records, { [key]: JSON.stringify(next) });
      return list();
    }
    if (!car) {
      if (action === "cars-delete") return list();
      throw new Error("This car is unavailable.");
    }
    if (action === "cars-delete") {
      carStore_(cloud, records, Object.fromEntries(Object.keys(records)
        .filter(name => name === key || name.startsWith(key + ".")).map(name => [name, null])));
      return list();
    }
    if (action === "cars-reminder-save" || action === "cars-reminder-delete") {
      const previous = car.reminders.find(reminder => reminder.id === value.id);
      if (action === "cars-reminder-delete") car.reminders = car.reminders.filter(reminder => reminder !== previous);
      else {
        const reminder = carReminder_(value, previous);
        if (previous) Object.assign(previous, reminder);
        else if (car.reminders.length >= CAR_REMINDER_LIMIT) throw new Error("A car can have up to " + CAR_REMINDER_LIMIT + " reminders.");
        else car.reminders.push(reminder);
      }
      car.revision = Utilities.getUuid();
      carStore_(cloud, records, { [key]: JSON.stringify(car) });
      return list();
    }
    if (action !== "cars-log-save" && action !== "cars-log-delete") throw new Error("Invalid Car care action.");
    const previous = log.find(entry => entry.id === value.id);
    if (action === "cars-log-delete" && !previous) return list();
    const changes = {};
    // Each month of the log that this touches, without the entry's earlier version.
    const month = day => {
      const name = carLogKey_(prefix, carId, day);
      changes[name] = changes[name] || JSON.parse(records[name] || "[]").filter(entry => entry.id !== value.id);
      return changes[name];
    };
    if (previous) month(previous.day);
    let spending;
    if (action === "cars-log-save") {
      const entry = carEntry_(value, car);
      spending = carSpending_(store, claims, car, entry, previous, value.money === true);
      month(entry.day).push(entry);
      if (carComplete_(car, entry, previous)) car.revision = Utilities.getUuid();
    } else {
      spending = previous.money ? carSpending_(store, claims, car, { ...previous }, previous, false) : {};
    }
    for (const [name, entries] of Object.entries(changes)) changes[name] = entries.length ? JSON.stringify(entries) : null;
    changes[key] = JSON.stringify(car);
    carSaveBoth_(store, cloud, records, changes, spending);
    return list();
  } finally {
    lock.releaseLock();
  }
}
