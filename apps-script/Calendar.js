function calendarRequest_(claims, action, value = {}) {
  const store = PropertiesService.getScriptProperties();
  const prefix = calendarPrefix_(claims.email);
  if (action === "account") return { email: claims.email };
  if (action === "calendar-get") {
    const saved = scheduleId_(value.id) && store.getProperty(prefix + value.id);
    if (!saved) throw new Error("That event is unavailable.");
    return { event: JSON.parse(saved) };
  }
  if (action === "calendar-list") {
    const { from, to } = value;
    if (!scheduleDate_(from) || !scheduleDate_(to) || from > to ||
        Date.parse(to) - Date.parse(from) > 42 * 86400000) {
      throw new Error("Choose a valid calendar range.");
    }
    const records = store.getProperties();
    const events = Object.keys(records).filter(key => key.startsWith(prefix))
      .map(key => JSON.parse(records[key]))
      .filter(event => event.start.slice(0, 10) <= to && calendarLastDay_(event) >= from)
      .sort((first, second) => first.start.localeCompare(second.start) || first.title.localeCompare(second.title));
    const tasks = readChecklist_(store, checklistKey_(claims.email))
      .filter(task => task.due && task.due >= from && task.due <= to);
    return { events, tasks };
  }
  if (!["calendar-save", "calendar-delete"].includes(action)) throw new Error("Invalid calendar action.");
  const { id, revision } = value;
  if (!scheduleId_(id)) throw new Error("Invalid event ID.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = prefix + id;
    const saved = store.getProperty(key);
    const current = saved && JSON.parse(saved);
    if (action === "calendar-delete") {
      if (current && current.revision !== revision) throw new Error("This event changed. Refresh and try again.");
      if (current) store.deleteProperty(key);
      return { deleted: true };
    }
    const event = calendarEvent_(value);
    if (current?.pollId) event.pollId = current.pollId;
    if (current && ["title", "start", "end", "allDay", "location", "notes"].every(field => current[field] === event[field])) {
      return { event: current };
    }
    if ((current ? current.revision : null) !== revision) throw new Error("This event changed. Refresh and try again.");
    event.revision = Utilities.getUuid();
    store.setProperty(key, JSON.stringify(event));
    return { event };
  } finally {
    lock.releaseLock();
  }
}

function calendarPrefix_(email) {
  return "calendar." + checklistKey_(email) + ".";
}

function calendarLastDay_(event) {
  if (event.allDay || !event.end.endsWith("T00:00")) return event.end.slice(0, 10);
  return new Date(Date.parse(event.end.slice(0, 10)) - 86400000).toISOString().slice(0, 10);
}

function calendarEvent_(value) {
  const { id, start, end, allDay } = value;
  const validTime = time => typeof time === "string" && scheduleDate_(time.slice(0, 10)) &&
    (allDay ? time.length === 10 : /^T(?:[01]\d|2[0-3]):[0-5]\d$/.test(time.slice(10)));
  if (typeof allDay !== "boolean" || !validTime(start) || !validTime(end) ||
      start > end || (!allDay && start === end)) throw new Error("Choose a valid start and end.");
  const title = calendarText_(value.title, 120);
  if (!title) throw new Error("Enter an event title.");
  return { id, title, start, end, allDay, location: calendarText_(value.location, 160),
    notes: calendarText_(value.notes, 500) };
}

function calendarText_(value, limit) {
  if (typeof value !== "string" || value.length > limit) throw new Error("An event field is invalid or too long.");
  return value.trim();
}
