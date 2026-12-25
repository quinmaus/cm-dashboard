function calendarRequest_(claims, action, value = {}) {
  const store = PropertiesService.getScriptProperties();
  const prefix = calendarPrefix_(claims.email);
  if (action === "account") return { email: claims.email };
  if (action === "calendar-google-import") return calendarGoogleImport_(store, claims.email, value);
  if (action.startsWith("calendar-invite-")) return calendarInvites_(store, claims.email, action, value);
  if (action === "calendar-get") {
    const saved = scheduleId_(value.id) && store.getProperty(prefix + value.id);
    if (saved) return { event: JSON.parse(saved) };
    const shared = calendarShared_(store.getProperties(), claims.email).find(event => event.id === value.id);
    if (!shared) throw new Error("That event is unavailable.");
    return { event: shared };
  }
  if (action === "calendar-list") {
    const { from, to } = value;
    if (!scheduleDate_(from) || !scheduleDate_(to) || from > to ||
        Date.parse(to) - Date.parse(from) > 42 * 86400000) {
      throw new Error("Choose a valid calendar range.");
    }
    const records = store.getProperties();
    const own = Object.keys(records).filter(key => key.startsWith(prefix)).map(key => JSON.parse(records[key]));
    const events = [...own, ...calendarShared_(records, claims.email)]
      .filter(event => event.start.slice(0, 10) <= to && calendarLastDay_(event) >= from)
      .sort((first, second) => first.start.localeCompare(second.start) || first.title.localeCompare(second.title));
    const tasks = platformCanUse_(claims.email, "checklist", claims)
      ? readChecklist_(store, checklistKey_(claims.email)).filter(task => task.due && task.due >= from && task.due <= to) : [];
    const showBillTitles = JSON.parse(deviceRead_(store, "money-preferences." + emailDigest_(claims.email.toLowerCase())) || "{}").showBillTitles;
    const moneyPrefix = everydayPrefix_(claims.email);
    const money = Object.entries(records).filter(([key]) => key.startsWith(moneyPrefix))
      .map(([, json]) => JSON.parse(json))
      .filter(item => ["bill", "goal"].includes(item.type) && !item.done && item.day && item.day >= from && item.day <= to)
      .map(item => ({ day: item.day, title: item.type === "goal" ? "Savings goal · " + item.title
        : showBillTitles ? "Bill due · " + item.title : "Bill due" }))
      .sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
    const planning = planningItems_(records, claims.email)
      .filter(item => ["reminder", "routine"].includes(item.kind) && !item.done && !item.paused)
      .map(item => ({ id: item.id, kind: item.kind, title: item.title, day: item.snoozed || item.day }))
      .filter(item => item.day && item.day >= from && item.day <= to)
      .sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
    let school = [];
    if (platformCanUse_(claims.email, "school", claims)) {
      try {
        school = schoolWork_(claims.email).filter(item => item.due && item.due >= from && item.due <= to)
          .map(({ id, classId, className, kind, title, due, done }) => ({ id, classId, className, kind, title, day: due, done }))
          .sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
      } catch { school = null; /* Calendar says that School is missing. */ }
    }
    return { events, tasks, school,
      money: platformCanUse_(claims.email, "money", claims) ? money : [],
      planning: platformCanUse_(claims.email, "planning", claims) ? planning : [] };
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
      if (current) {
        for (const invite of calendarInviteRecords_(store.getProperties()).filter(invite => invite.eventKey === key && !invite.deleted)) {
          const inviteKey = "calendar.invite." + invite.id;
          if (invite.response) store.deleteProperty(inviteKey);
          else {
            invite.deleted = { title: current.title, revision: current.revision };
            store.setProperty(inviteKey, JSON.stringify(invite));
          }
        }
        store.deleteProperty(key);
      }
      return { deleted: true };
    }
    const event = calendarEvent_(value);
    if (current?.pollId) event.pollId = current.pollId;
    if (current && ["title", "start", "end", "allDay", "location", "notes"].every(field => current[field] === event[field])) {
      return { event: current };
    }
    if ((current ? current.revision : null) !== revision) throw new Error("This event changed. Refresh and try again.");
    if (current) {
      for (const invite of calendarInviteRecords_(store.getProperties())) {
        if (invite.eventKey === key && !invite.deleted && !invite.response && !invite.seenRevision) {
          invite.seenRevision = current.revision;
          store.setProperty("calendar.invite." + invite.id, JSON.stringify(invite));
        }
      }
    }
    event.revision = Utilities.getUuid();
    store.setProperty(key, JSON.stringify(event));
    return { event };
  } finally {
    lock.releaseLock();
  }
}

function calendarGoogleImport_(store, account, value) {
  if (typeof value.googleId !== "string" || !value.googleId || value.googleId.length > 1024 ||
      !Array.isArray(value.guests) || value.guests.length > 25) {
    throw new Error("This event cannot be imported with all its guests.");
  }
  const email = account.toLowerCase();
  const guests = [...new Set(value.guests.map(guest => {
    if (typeof guest !== "string" || guest.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(guest)) {
      throw new Error("A Google Calendar guest has an unsupported email address.");
    }
    return guest.toLowerCase();
  }))].filter(guest => guest !== email);
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "google-calendar:" + value.googleId)
    .slice(0, 16).map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
  const id = hash.replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
  const event = calendarEvent_({ ...value, id });
  const eventKey = calendarPrefix_(account) + id;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (store.getProperty(eventKey)) return { imported: false };
    event.revision = Utilities.getUuid();
    const updates = { [eventKey]: JSON.stringify(event) };
    for (const guest of guests) {
      const inviteId = Utilities.getUuid();
      updates["calendar.invite." + inviteId] = JSON.stringify({
        id: inviteId, owner: account, email: guest, eventKey, accepted: false
      });
    }
    store.setProperties(updates);
    platformAutoInvite_(store, account, guests, "cal");
    return { imported: true };
  } finally {
    lock.releaseLock();
  }
}

// Anyone opening an invitation link joins that event, even if the link was made for another
// address. Returns their own invitation, or null if the link is closed. The caller must hold the script lock.
function calendarLinkInvite_(store, account, id) {
  const email = account.toLowerCase();
  const link = scheduleId_(id) && JSON.parse(store.getProperty("calendar.invite." + id) || "null");
  if (!link || link.deleted || link.owner.toLowerCase() === email || !store.getProperty(link.eventKey)) return null;
  if (link.email === email) return link;
  if (link.response) return null;
  const invites = calendarInviteRecords_(store.getProperties()).filter(invite => invite.eventKey === link.eventKey && !invite.deleted);
  let invite = invites.find(invite => invite.email === email);
  if (!invite) {
    if (invites.length >= 25) return null;
    invite = { id: Utilities.getUuid(), owner: link.owner, email, eventKey: link.eventKey, accepted: false };
    store.setProperty("calendar.invite." + invite.id, JSON.stringify(invite));
  }
  return invite;
}

function calendarLinkSignIn_(account, id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    calendarLinkInvite_(PropertiesService.getScriptProperties(), account, id);
  } finally {
    lock.releaseLock();
  }
}

// Covers invitations sent before they granted Calendar on their own.
function calendarSignInInvite_(account) {
  const store = PropertiesService.getScriptProperties();
  const email = account.toLowerCase();
  if (JSON.parse(store.getProperty(platformUserKey_(email)) || "{}").calInvited) return;
  const records = store.getProperties();
  const invite = calendarInviteRecords_(records)
    .find(invite => invite.email === email && !invite.deleted && !invite.response && records[invite.eventKey]);
  if (!invite) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAutoInvite_(store, invite.owner, [email], "cal");
  } finally {
    lock.releaseLock();
  }
}

function calendarInviteRecords_(records) {
  return Object.entries(records).filter(([key]) => key.startsWith("calendar.invite."))
    .map(([, json]) => JSON.parse(json));
}

function calendarShared_(records, email) {
  return calendarInviteRecords_(records)
    .filter(invite => invite.email === email.toLowerCase() && invite.accepted && !invite.deleted && records[invite.eventKey])
    .map(invite => calendarGuestEvent_(JSON.parse(records[invite.eventKey]), invite));
}

function calendarGuestEvent_(event, invite) {
  return { ...event, invitedBy: invite.owner, invitationId: invite.id, readOnly: true };
}

function calendarInvites_(store, account, action, value) {
  const email = account.toLowerCase();
  if (action === "calendar-invite-inbox") {
    const records = store.getProperties();
    const all = calendarInviteRecords_(records);
    const entries = all.filter(invite => !invite.deleted && records[invite.eventKey]);
    const invites = entries
      .filter(invite => invite.email === email && !invite.accepted && !invite.response)
      .map(invite => ({ id: invite.id, organizer: invite.owner, event: JSON.parse(records[invite.eventKey]) }));
    const notices = entries
      .filter(invite => invite.owner.toLowerCase() === email && invite.response && !invite.dismissed)
      .map(invite => ({ id: invite.id, email: invite.email, response: invite.response,
        title: JSON.parse(records[invite.eventKey]).title }));
    const updates = all.filter(invite => invite.email === email && !invite.response).flatMap(invite => {
      const event = invite.deleted || JSON.parse(records[invite.eventKey] || "null");
      if (!event || (!invite.deleted && (!invite.seenRevision || invite.seenRevision === event.revision))) return [];
      return [{ id: invite.id, organizer: invite.owner, title: event.title, revision: event.revision,
        deleted: Boolean(invite.deleted), event: invite.deleted ? null : event }];
    });
    return { invites, notices, updates };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (["calendar-invite-accept", "calendar-invite-decline", "calendar-invite-leave",
      "calendar-invite-dismiss", "calendar-invite-dismiss-update"].includes(action)) {
      const id = action === "calendar-invite-accept" ? calendarLinkInvite_(store, account, value.id)?.id : value.id;
      const key = scheduleId_(id) && "calendar.invite." + id;
      const invite = key && JSON.parse(store.getProperty(key) || "null");
      if (action === "calendar-invite-dismiss-update") {
        if (invite?.email === email && !invite.response) {
          const current = invite.deleted || JSON.parse(store.getProperty(invite.eventKey) || "null");
          if (current?.revision === value.revision && Boolean(invite.deleted) === value.deleted) {
            if (invite.deleted) store.deleteProperty(key);
            else {
              invite.seenRevision = current.revision;
              store.setProperty(key, JSON.stringify(invite));
            }
          }
        }
        return {};
      }
      if (action === "calendar-invite-dismiss") {
        if (invite?.owner.toLowerCase() === email && invite.response && !invite.dismissed) {
          invite.dismissed = true;
          store.setProperty(key, JSON.stringify(invite));
        }
        return {};
      }
      const event = invite && !invite.deleted && invite.email === email && JSON.parse(store.getProperty(invite.eventKey) || "null");
      if (!event) throw new Error("This invitation is unavailable for the signed-in account.");
      if (action !== "calendar-invite-accept") {
        const response = action === "calendar-invite-leave" ? "removed" : "declined";
        if (invite.response === response) return {};
        if (invite.response || invite.accepted !== (response === "removed")) {
          throw new Error("This invitation has changed. Refresh and try again.");
        }
        invite.accepted = false;
        invite.response = response;
        store.setProperty(key, JSON.stringify(invite));
        return {};
      }
      if (invite.response) throw new Error("This invitation is closed. Ask the organizer for a new invitation.");
      if (!invite.accepted) {
        invite.accepted = true;
        store.setProperty(key, JSON.stringify(invite));
      }
      return { event: calendarGuestEvent_(event, invite) };
    }
    const eventKey = calendarPrefix_(account) + value.eventId;
    if (!scheduleId_(value.eventId) || !store.getProperty(eventKey)) throw new Error("Save your event before inviting people.");
    const invites = calendarInviteRecords_(store.getProperties()).filter(invite => invite.eventKey === eventKey && !invite.deleted);
    if (action === "calendar-invite-add") {
      const to = typeof value.email === "string" ? value.email.trim().toLowerCase() : "";
      if (to.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || to === email) {
        throw new Error("Enter the invitee’s Google account email.");
      }
      if (!invites.some(invite => invite.email === to)) {
        if (invites.length >= 25) throw new Error("This event has reached its limit of 25 invitees.");
        const invite = { id: Utilities.getUuid(), owner: account, email: to, eventKey, accepted: false };
        store.setProperty("calendar.invite." + invite.id, JSON.stringify(invite));
        invites.push(invite);
        platformAutoInvite_(store, account, [to], "cal");
      }
    } else if (action === "calendar-invite-remove") {
      const index = invites.findIndex(invite => invite.id === value.id);
      if (index >= 0) store.deleteProperty("calendar.invite." + invites.splice(index, 1)[0].id);
    } else if (action !== "calendar-invite-list") throw new Error("Unknown invitation action.");
    return { invites: invites.map(({ id, email, accepted, response }) => ({ id, email, accepted, response })) };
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
