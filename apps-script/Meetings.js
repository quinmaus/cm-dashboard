// Meeting notes at meetings.charlesmaus.com: an agenda with notes, what was decided, and who does what next.
// A meeting is private to its creator, or shared with one Group Space, whose members can all write in it. Each
// one is a record in the storage service (Storage.js), under its creator's or its space's prefix, so the key
// alone decides who can open it.
const MEETING_LIMITS = { topics: 40, decisions: 60, actions: 60, notes: 4000, meeting: 60000, place: 300000 };
const MEETING_KINDS = ["topics", "decisions", "actions"];
// Today shows to-dos that are due this soon.
const MEETING_SOON_DAYS = 4;

function meetingPrefix_(email) {
  return "meetings." + emailDigest_(email.toLowerCase()) + ".";
}
const meetingSpacePrefix_ = space => "meetings.space." + space + ".";

// Everywhere this person's meetings can be: their own, and those of their Group Spaces.
function meetingPlaces_(email, claims) {
  const spaces = platformCanUse_(email, "spaces", claims)
    ? spaceSpaces_(PropertiesService.getScriptProperties().getProperties()).filter(space => spaceRole_(space, email)) : [];
  return [{ prefix: meetingPrefix_(email), space: null }, ...spaces.map(space => ({ prefix: meetingSpacePrefix_(space.id), space }))];
}

function meetingRead_(places, id = "") {
  const records = cloudStore_().getProperties(...places.map(place => place.prefix + id));
  return Object.entries(records).map(([key, json]) =>
    ({ key, place: places.find(place => key.startsWith(place.prefix)), meeting: JSON.parse(json) }));
}

// "Me" is only stored in private meetings. In shared ones it would mean someone else to everyone else.
const meetingIsMe_ = (who, email) => ["me", email].includes((who || "").toLowerCase());
const meetingWho_ = (who, email, space) => meetingIsMe_(who, email) ? (space ? email : "Me") : who;

function meetingActions_({ place, meeting }, email) {
  return meeting.actions.filter(action => !action.done).map(action => ({ ...action, meetingId: meeting.id, meeting: meeting.title,
    series: meeting.series, mine: meetingIsMe_(action.who, email), ...(place.space && { space: place.space.title }) }));
}

function meetingView_({ place, meeting }, email) {
  const { space } = place;
  const event = PropertiesService.getScriptProperties().getProperty(calendarPrefix_(email) + meeting.id);
  const start = event && JSON.parse(event).start;
  return { ...meeting, today: planningDay_(), me: email, space: space && spaceSummary_(space), members: space ? [space.owner, ...space.members] : [],
    mine: meeting.owner === email, manage: meeting.owner === email || space?.owner === email,
    calendar: !platformCanUse_(email, "cal") ? "off" : !event ? "none" : start.slice(0, 16) === meetingStart_(meeting) ? "added" : "moved" };
}

const meetingStart_ = meeting => meeting.day + (meeting.time ? "T" + meeting.time : "");

// Both people's changes to the same notes are kept. "base" is what this person started from.
function meetingMerge_(base, mine, theirs) {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const from = base.split("\n");
  const change = text => {
    const lines = text.split("\n");
    let start = 0, end = 0;
    while (start < Math.min(from.length, lines.length) && from[start] === lines[start]) start++;
    while (end < Math.min(from.length, lines.length) - start && from[from.length - 1 - end] === lines[lines.length - 1 - end]) end++;
    return { start, end: from.length - end, lines: lines.slice(start, lines.length - end) };
  };
  const [ours, other] = [change(mine), change(theirs)];
  const saved = theirs.split("\n");
  // Saving again after a lost answer adds nothing twice.
  const fresh = ours.lines.filter(line => line.trim() && !saved.includes(line));
  if (ours.start === ours.end && !fresh.length) return theirs;
  const [first, second] = other.end <= ours.start ? [other, ours] : ours.end <= other.start ? [ours, other] : [];
  // Both changed the same lines, so this person's go below the other's.
  if (!first) return [...saved, ...fresh].join("\n");
  return [...from.slice(0, first.start), ...first.lines, ...from.slice(first.end, second.start), ...second.lines, ...from.slice(second.end)].join("\n");
}

// A topic, decision or to-do, with only the fields that were sent changed.
function meetingItem_(kind, saved, input, base, email, space) {
  const has = field => input[field] !== undefined;
  const item = { ...saved, id: input.id };
  if (!saved || has("title")) item.title = scheduleText_(input.title, kind === "decisions" ? 500 : 160);
  if (kind === "decisions") return item;
  if (has("done")) {
    if (typeof input.done !== "boolean") throw new Error("Choose whether it's done.");
    item.done = input.done;
  }
  if (kind === "topics") {
    if (has("minutes")) {
      if (!Number.isInteger(input.minutes) || input.minutes < 0 || input.minutes > 600) throw new Error("Enter up to 600 minutes.");
      item.minutes = input.minutes;
    }
    if (has("notes")) {
      const tooLong = "Notes on one topic can be up to 4,000 characters.";
      if ([input.notes, base?.notes ?? ""].some(text => typeof text !== "string" || text.length > MEETING_LIMITS.notes)) throw new Error(tooLong);
      item.notes = meetingMerge_(base?.notes ?? "", input.notes, saved?.notes || "");
      if (item.notes.length > MEETING_LIMITS.notes) throw new Error(tooLong);
    }
    return item;
  }
  if (has("who")) item.who = meetingWho_(calendarText_(input.who, 254), email, space);
  if (has("due")) item.due = input.due ? everydayDate_(input.due) : "";
  return item;
}

function meetingTime_(time) {
  if (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Choose a valid time.");
  return time || "";
}

// For a space that has meetings, which its members need the app for. The caller holds the script lock.
function meetingInvite_(store, actor, space, emails = [space.owner, ...space.members]) {
  platformAutoInvite_(store, actor, emails, "meetings");
}

// Someone who joins a space can open its meetings. Joining still works while the storage service is unavailable.
function meetingSpaceJoined_(store, space, email) {
  let shared = [];
  try { shared = Object.keys(cloudStore_().getProperties(meetingSpacePrefix_(space.id))); }
  catch { /* They can ask for the app on the homepage. */ }
  if (shared.length) meetingInvite_(store, space.owner, space, [email]);
}

// For Search, which leaves meetings out while the storage service can't be reached.
function meetingVisibleElsewhere_(email) {
  try { return platformCanUse_(email, "meetings") ? meetingRead_(meetingPlaces_(email)) : []; }
  catch { return []; }
}

const meetingText_ = meeting => [meeting.people, ...meeting.topics.flatMap(topic => [topic.title, topic.notes]),
  ...meeting.decisions.map(decision => decision.title), ...meeting.actions.flatMap(action => [action.title, action.who])].join("\n");

function meetingCalendar_(claims, meeting, length) {
  platformAccess_(claims.email, "cal", claims);
  if (!Number.isInteger(length) || length < 5 || length > 1440) throw new Error("Choose how long the meeting is.");
  const saved = PropertiesService.getScriptProperties().getProperty(calendarPrefix_(claims.email) + meeting.id);
  const event = saved ? JSON.parse(saved) : { location: "", notes: "", revision: null };
  const start = meetingStart_(meeting);
  const end = meeting.time ? new Date(Date.parse(start + "Z") + length * 60000).toISOString().slice(0, 16) : start;
  calendarRequest_(claims, "calendar-save", { id: meeting.id, title: meeting.title.slice(0, 120), start, end, allDay: !meeting.time,
    location: event.location, notes: event.notes, revision: event.revision });
}

function meetingRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Meeting notes is unavailable.");
  checklistSession_(claims, action);
  platformAccess_(claims.email, "meetings", claims);
  const input = value || {};
  const email = claims.email.toLowerCase();
  const today = planningDay_();
  if (action === "meetings-due") {
    const until = planningShift_(today, MEETING_SOON_DAYS);
    return { today, items: meetingRead_(meetingPlaces_(email, claims)).flatMap(found => meetingActions_(found, email))
      .filter(item => item.mine && item.due && item.due <= until)
      .map(item => ({ id: item.id, meetingId: item.meetingId, title: item.title, meeting: item.meeting, day: item.due, overdue: item.due < today })) };
  }
  if (action === "meetings-list") {
    const places = meetingPlaces_(email, claims);
    const found = meetingRead_(places);
    return { today, me: email, spaces: places.filter(place => place.space).map(place => spaceSummary_(place.space)),
      open: found.flatMap(entry => meetingActions_(entry, email)),
      meetings: found.map(({ place, meeting }) => ({ id: meeting.id, title: meeting.title, day: meeting.day, time: meeting.time, people: meeting.people,
        space: place.space && spaceSummary_(place.space), topics: meeting.topics.length, decisions: meeting.decisions.length,
        actions: meeting.actions.length, open: meeting.actions.filter(item => !item.done).length })) };
  }
  if (action === "meetings-search") {
    const term = scheduleText_(input.query, 100).toLowerCase();
    return { ids: meetingRead_(meetingPlaces_(email, claims)).filter(({ meeting }) =>
      (meeting.title + "\n" + meetingText_(meeting)).toLowerCase().includes(term)).map(({ meeting }) => meeting.id) };
  }
  if (!scheduleId_(input.id)) throw new Error("Choose a meeting.");
  const unavailable = () => new Error("This meeting is unavailable.");
  const find = id => meetingRead_(meetingPlaces_(email, claims), id)[0];
  if (action === "meetings-get" || action === "meetings-calendar") {
    const found = find(input.id);
    if (!found) throw unavailable();
    if (action === "meetings-calendar") meetingCalendar_(claims, found.meeting, input.length);
    return meetingView_(found, email);
  }
  if (!["meetings-save", "meetings-delete", "meetings-item-save", "meetings-item-delete", "meetings-item-move"].includes(action)) {
    throw new Error("Invalid Meeting notes action.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = PropertiesService.getScriptProperties();
    const cloud = cloudStore_();
    const found = find(input.id);
    const write = (place, meeting) => {
      const key = place.prefix + meeting.id;
      const json = JSON.stringify(meeting);
      const before = found ? JSON.stringify(found.meeting) : "";
      const moved = found && found.key !== key;
      if (json.length > before.length || moved) {
        if (json.length > MEETING_LIMITS.meeting) throw new Error("This meeting is full. Start a new one for the rest.");
        const others = Object.entries(cloud.getProperties(place.prefix)).filter(([other]) => other !== key);
        if (others.reduce((sum, [other, text]) => sum + other.length + text.length, key.length + json.length) > MEETING_LIMITS.place) {
          throw new Error((place.space ? place.space.title + " has" : "You have") + " no room left for meetings. Delete old ones first.");
        }
      }
      if (json !== before || moved) cloud.update({ set: { [key]: json }, ...(moved && { remove: [found.key] }) });
      return meetingView_({ place, meeting }, email);
    };

    if (action === "meetings-save") {
      const target = input.space || "";
      if (found && found.meeting.owner !== email && target !== (found.place.space?.id || "")) {
        throw new Error("Only the person who made this meeting can change who it's shared with.");
      }
      let place = { prefix: meetingPrefix_(email), space: null };
      if (target) {
        platformAccess_(email, "spaces", claims);
        const space = spaceGet_(store, target);
        spaceRequire_(space, email);
        place = { prefix: meetingSpacePrefix_(space.id), space };
      }
      const details = { title: scheduleText_(input.title, 120), day: everydayDate_(input.day), time: meetingTime_(input.time),
        people: calendarText_(input.people || "", 600) };
      let meeting = { id: input.id, owner: email, series: input.id, topics: [], decisions: [], actions: [], ...found?.meeting, ...details };
      if (!found && input.previous) {
        // A follow-up starts with the topics that weren't covered. Open to-dos stay in the meeting they came from.
        const previous = scheduleId_(input.previous) && find(input.previous)?.meeting;
        if (!previous) throw unavailable();
        meeting = { ...meeting, series: previous.series, previous: previous.id,
          topics: previous.topics.filter(topic => !topic.done).map(topic => ({ ...topic, id: Utilities.getUuid(), notes: "" })) };
      }
      const moved = found && found.place.prefix !== place.prefix;
      if (moved) meeting.actions = meeting.actions.map(item => item.who ? { ...item, who: meetingWho_(item.who, email, place.space) } : item);
      const view = write(place, meeting);
      if (place.space && (!found || moved)) meetingInvite_(store, email, place.space);
      return view;
    }

    if (action === "meetings-delete") {
      if (!found) return {};
      if (!meetingView_(found, email).manage) throw new Error("Only the person who made this meeting or the space's owner can delete it.");
      cloud.deleteProperty(found.key);
      return {};
    }

    if (!found) throw unavailable();
    const { kind } = input;
    const itemId = action === "meetings-item-save" ? input.item?.id : input.itemId;
    if (!MEETING_KINDS.includes(kind) || !scheduleId_(itemId)) throw new Error("Choose something in this meeting.");
    const { place, meeting } = found;
    const list = meeting[kind];
    const saved = list.find(item => item.id === itemId);
    const others = list.filter(item => item !== saved);
    let next;
    if (action === "meetings-item-delete") next = others;
    else if (action === "meetings-item-move") {
      if (!saved) throw new Error("Someone deleted this.");
      const at = others.findIndex(item => item.id === input.before);
      next = at < 0 ? [...others, saved] : [...others.slice(0, at), saved, ...others.slice(at)];
    } else {
      if (!saved && !input.add) throw new Error("Someone deleted this.");
      if (!saved && list.length >= MEETING_LIMITS[kind]) throw new Error("This list is full. Start a new meeting for the rest.");
      const item = meetingItem_(kind, saved, input.item, input.base, email, place.space);
      next = saved ? list.map(other => other === saved ? item : other) : [...list, item];
    }
    return write(place, { ...meeting, [kind]: next });
  } finally {
    lock.releaseLock();
  }
}
