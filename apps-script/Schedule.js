function scheduleRequest_(action, value, claims) {
  const store = PropertiesService.getScriptProperties();
  const input = value || {};
  if (action === "poll-read") {
    const poll = schedulePoll_(store, input.id);
    scheduleAccess_(store, poll, claims, input.guest);
    const member = poll.spaceId && spaceRole_(spaceGet_(store, poll.spaceId), claims?.email);
    const reply = member ? poll.replies[poll.replyKeys.indexOf(scheduleMemberKey_(store, poll.id, claims.email.toLowerCase()))] : undefined;
    return { ...schedulePublic_(poll), ...(reply ? { mySlots: reply } : {}) };
  }
  if (action === "poll-manage") {
    const poll = schedulePoll_(store, input.id);
    // A guest can answer a shared poll without having Group Spaces.
    if (poll.spaceId && !platformCanUse_(claims?.email, "spaces", claims)) return { organizer: false };
    const member = poll.spaceId && spaceRole_(spaceGet_(store, poll.spaceId), claims?.email);
    if (poll.spaceId && !member) return { organizer: false };
    const organizer = Boolean(claims && poll.owner === claims.email);
    return { organizer, spaceId: member ? poll.spaceId : undefined, messageId: organizer ? poll.messageId : undefined };
  }
  if (!["poll-create", "poll-submit", "poll-confirm"].includes(action)) throw new Error("Invalid scheduling action.");
  if (action !== "poll-submit" && !claims) throw new Error("Sign in to manage a poll.");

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
      if (input.id !== undefined && !scheduleId_(input.id)) throw new Error("Invalid poll ID.");
      const id = input.id || Utilities.getUuid();
      const existing = store.getProperty("schedule." + id);
      if (existing) {
        const poll = JSON.parse(existing);
        if (poll.owner !== claims.email || poll.spaceId !== input.spaceId) throw new Error("Choose another poll ID.");
        scheduleAccess_(store, poll, claims);
        return { id };
      }
      const saved = { id, title, zone, dates: dates.slice().sort(), start, end, replyKeys: [], owner: claims.email };
      const updates = {};
      if (input.spaceId !== undefined) {
        platformAccess_(claims.email, "spaces", claims);
        const space = spaceGet_(store, input.spaceId);
        spaceRequire_(space, claims.email);
        saved.spaceId = space.id;
        space.polls.push(id);
        const serialized = JSON.stringify(space);
        if (Utilities.newBlob(serialized).getBytes().length > 8500) throw new Error("This space has reached its storage limit.");
        updates[SPACE_PREFIX + space.id] = serialized;
      }
      if (input.messageId !== undefined) {
        const email = claims.email.toLowerCase();
        if (!scheduleId_(input.messageId) ||
            !readInbox_(store, inboxKey_(email)).some(message => message.id === input.messageId)) {
          throw new Error("The source message is unavailable.");
        }
        saved.messageId = input.messageId;
        updates[messagePollKey_(email, input.messageId)] = id;
      }
      updates["schedule." + id] = JSON.stringify(saved);
      store.setProperties(updates);
      return { id };
    }

    const poll = schedulePoll_(store, input.id);
    scheduleAccess_(store, poll, claims, action === "poll-submit" ? input.guest : undefined);
    if (action === "poll-confirm") {
      if (poll.owner !== claims.email) throw new Error("Only the organizer can confirm this poll.");
      if (poll.confirmed) return { poll: schedulePublic_(poll) };
      if (!poll.dates.includes(input.day) || !Number.isInteger(input.slot) ||
          input.slot < poll.start || input.slot >= poll.end) throw new Error("Choose a slot from this poll.");
      const start = scheduleSlot_(input.day, input.slot, poll.zone);
      const end = new Date(start.getTime() + 30 * 60000);
      const denver = instant => Utilities.formatDate(instant, "America/Denver", "yyyy-MM-dd'T'HH:mm");
      const event = calendarEvent_({
        id: poll.id, title: poll.title, start: denver(start), end: denver(end),
        allDay: false, location: "", notes: ""
      });
      event.pollId = poll.id;
      event.revision = Utilities.getUuid();
      poll.confirmed = { day: input.day, slot: input.slot, eventDay: event.start.slice(0, 10) };
      if (poll.spaceId) {
        poll.event = event;
        const { replies, ...saved } = poll;
        store.setProperty("schedule." + poll.id, JSON.stringify(saved));
        return { poll: schedulePublic_(poll) };
      }
      const { replies, ...saved } = poll;
      store.setProperties({
        ["schedule." + poll.id]: JSON.stringify(saved),
        [calendarPrefix_(claims.email) + event.id]: JSON.stringify(event)
      });
      return { poll: schedulePublic_(poll) };
    }
    if (poll.confirmed) throw new Error("This poll is closed.");
    const member = poll.spaceId && spaceRole_(spaceGet_(store, poll.spaceId), claims?.email);
    const key = member ? scheduleMemberKey_(store, poll.id, claims.email.toLowerCase()) : input.key;
    if (!scheduleId_(input.key)) throw new Error("Invalid response key.");
    if (typeof input.slots !== "string" || !/^[01]+$/.test(input.slots) ||
        input.slots.length !== poll.dates.length * (poll.end - poll.start)) {
      throw new Error("Choose availability on this poll.");
    }
    const index = poll.replyKeys.indexOf(key);
    if (index < 0 && poll.replyKeys.length >= 40) throw new Error("This poll has reached 40 responses.");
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
    return { key: input.key, poll: schedulePublic_(poll) };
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
  const { replies, replyKeys, owner, messageId, guestKey, spaceId, event, ...details } = poll;
  return { ...details, shared: Boolean(spaceId), responses: replies.length, counts };
}

function scheduleAccess_(store, poll, claims, guest) {
  if (!poll.spaceId) return;
  platformAvailable_("spaces");
  if (scheduleId_(guest) && guest === poll.guestKey) return;
  if (claims) platformAccess_(claims.email, "spaces", claims);
  const space = spaceGet_(store, poll.spaceId);
  if (!claims || !spaceRole_(space, claims.email)) throw new Error("This poll is unavailable. Sign in as a member or use a current guest invitation.");
}

function scheduleMemberKey_(store, id, email) {
  const digest = Utilities.computeHmacSha256Signature(id + "|" + email, store.getProperty("session.secret"));
  return "member." + Utilities.base64EncodeWebSafe(digest).replace(/=+$/, "");
}

function scheduleSlot_(day, slot, zone) {
  const pattern = "yyyy-MM-dd HH:mm";
  const local = day + " " + String(Math.floor(slot / 2)).padStart(2, "0") + (slot % 2 ? ":30" : ":00");
  const instant = Utilities.parseDate(local, zone, pattern);
  if (Utilities.formatDate(instant, zone, pattern) !== local) {
    throw new Error("Choose another slot. This time does not exist because of a clock change.");
  }
  return instant;
}
