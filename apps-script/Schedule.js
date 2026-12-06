function scheduleRequest_(action, value, claims) {
  const store = PropertiesService.getScriptProperties();
  const input = value || {};
  if (action === "poll-read") return schedulePublic_(schedulePoll_(store, input.id));
  if (!["poll-create", "poll-submit"].includes(action)) throw new Error("Invalid scheduling action.");
  if (action === "poll-create" && !claims) throw new Error("Sign in to create a poll.");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (action === "poll-create") {
      const title = scheduleText_(input.title, 100);
      const zone = scheduleText_(input.zone, 80);
      const { dates, start, end } = input;
      if (!Array.isArray(dates) || !dates.length || dates.length > 14 ||
          new Set(dates).size !== dates.length || !dates.every(scheduleDate_) ||
          !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 48 || start >= end) {
        throw new Error("Choose up to 14 dates and a valid time range.");
      }
      try {
        Utilities.formatDate(new Date(), zone, "HH:mm");
      } catch (error) {
        throw new Error("Choose a valid time zone.");
      }
      const id = Utilities.getUuid();
      store.setProperty("schedule." + id, JSON.stringify({
        id, title, zone, dates: dates.slice().sort(), start, end, replyKeys: []
      }));
      return { id };
    }

    const poll = schedulePoll_(store, input.id);
    if (!scheduleId_(input.key)) throw new Error("Invalid response key.");
    if (typeof input.slots !== "string" || !/^[01]+$/.test(input.slots) ||
        input.slots.length !== poll.dates.length * (poll.end - poll.start)) {
      throw new Error("Choose availability on this poll.");
    }
    const index = poll.replyKeys.indexOf(input.key);
    if (index < 0 && poll.replyKeys.length >= 40) throw new Error("This poll has reached 40 responses.");
    const key = input.key;
    const replyKey = "schedule.response." + poll.id + "." + key;
    const reply = input.slots;
    if (index < 0) {
      poll.replyKeys.push(key);
      poll.replies.push(reply);
      const { replies, ...saved } = poll;
      store.setProperties({ ["schedule." + poll.id]: JSON.stringify(saved), [replyKey]: reply });
    } else {
      store.setProperty(replyKey, reply);
      poll.replies[index] = reply;
    }
    return { key, poll: schedulePublic_(poll) };
  } finally {
    lock.releaseLock();
  }
}

function scheduleDate_(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function scheduleText_(value, max) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new Error("Fill in the required fields.");
  }
  return value.trim();
}

function scheduleId_(id) {
  return typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
}

function schedulePoll_(store, id) {
  if (!scheduleId_(id)) throw new Error("Poll not found.");
  const saved = store.getProperty("schedule." + id);
  if (!saved) throw new Error("Poll not found.");
  const poll = JSON.parse(saved);
  poll.replies = poll.replyKeys.map(key =>
    store.getProperty("schedule.response." + id + "." + key));
  return poll;
}

function schedulePublic_(poll) {
  const counts = Array(poll.dates.length * (poll.end - poll.start)).fill(0);
  poll.replies.forEach(reply => {
    for (let i = 0; i < counts.length; i++) counts[i] += Number(reply?.[i] || 0);
  });
  const { replies, replyKeys, ...details } = poll;
  return { ...details, responses: replies.length, counts };
}

