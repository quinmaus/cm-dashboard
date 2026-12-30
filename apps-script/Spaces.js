const SPACE_PREFIX = "space.";

function spaceGet_(store, id) {
  const saved = scheduleId_(id) && store.getProperty(SPACE_PREFIX + id);
  if (!saved) throw new Error("This space is unavailable.");
  return JSON.parse(saved);
}

function spaceRole_(space, email) {
  const account = email?.toLowerCase();
  if (space.owner === account) return "owner";
  if (space.members.includes(account)) return "member";
  return "";
}

function spaceRequire_(space, email, ownerOnly = false) {
  const role = spaceRole_(space, email);
  if (!role || (ownerOnly && role !== "owner")) throw new Error("You do not have access to this space action.");
  return role;
}

function spaceSave_(store, space) {
  const json = JSON.stringify(space);
  if (Utilities.newBlob(json).getBytes().length > 8500) throw new Error("This space has reached its storage limit.");
  store.setProperty(SPACE_PREFIX + space.id, json);
}

function spaceSummary_(space) {
  return { id: space.id, title: space.title };
}

function spaceSpaces_(records) {
  return Object.entries(records).filter(([key]) => key.startsWith(SPACE_PREFIX))
    .map(([, json]) => JSON.parse(json));
}

function spacePrefs_(store, email) {
  return { invitations: true, assignments: true, polls: true,
    ...JSON.parse(deviceRead_(store, "preferences." + emailDigest_(email)) || "{}") };
}

function spaceOverview_(store, email) {
  const records = store.getProperties();
  const spaces = spaceSpaces_(records);
  const mySpaces = spaces.filter(space => spaceRole_(space, email));
  return {
    spaces: mySpaces.map(spaceSummary_),
    invitations: spaces.filter(space => space.invites.includes(email)).map(spaceSummary_),
    assignments: mySpaces.flatMap(space => space.tasks.filter(task => !task.done && task.assignee === email)
      .map(task => ({ id: task.id, title: task.title, space: spaceSummary_(space) }))),
    cards: projectVisibleElsewhere_(records, email).filter(({ space }) => space).flatMap(({ board, cards }) =>
      cards.filter(card => card.assignee === email && !projectDone_(board, card))
        .map(card => ({ id: card.id, title: card.title, project: { id: board.id, title: board.title } }))),
    polls: mySpaces.flatMap(space => (space.polls || []).flatMap(id => {
      const saved = store.getProperty("schedule." + id);
      if (!saved) return [];
      const poll = JSON.parse(saved);
      if (poll.confirmed || poll.owner.toLowerCase() === email ||
          poll.replyKeys.includes(scheduleMemberKey_(store, id, email))) return [];
      return [{ id, title: poll.title, space: spaceSummary_(space) }];
    })),
    preferences: spacePrefs_(store, email)
  };
}

function spacePolls_(store, space, role) {
  return (space.polls || []).flatMap(id => {
    const saved = store.getProperty("schedule." + id);
    if (!saved) return [];
    const { title, confirmed, guestKey, event } = JSON.parse(saved);
    return [{ id, title, confirmed, event, ...(role === "owner" && guestKey ? { guestKey } : {}) }];
  });
}

function spaceView_(store, space, email) {
  const role = spaceRequire_(space, email);
  const polls = spacePolls_(store, space, role);
  // Missing when this person can't use Projects.
  const projects = platformCanUse_(email, "projects")
    ? projectBoards_(store.getProperties()).filter(board => board.space === space.id).map(({ id, title }) => ({ id, title })) : undefined;
  return {
    ...spaceSummary_(space), role, owner: space.owner, members: space.members,
    invites: role === "owner" ? space.invites : [], tasks: space.tasks, polls, projects,
    messages: space.messages || [], notes: space.notes || [], groceries: space.groceries || []
  };
}

// Each space has a walkie-talkie channel. Its server asks here who may join, and who owns it.
function walkieSpace_(claims, value) {
  checklistSession_(claims, "account");
  const space = spaceGet_(PropertiesService.getScriptProperties(), value?.id);
  return { email: claims.email, title: space.title, owner: spaceRequire_(space, claims.email) === "owner" };
}

function spaceRequest_(claims, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Group Spaces is unavailable.");
  checklistSession_(claims, action);
  const store = PropertiesService.getScriptProperties();
  const email = claims.email.toLowerCase();
  if (action === "spaces-list") return spaceOverview_(store, email);
  if (action === "spaces-get") return spaceView_(store, spaceGet_(store, value.id), email);
  if (action === "spaces-search") return { items: spaceSearch_(store, claims.email, value) };
  if (action === "spaces-preferences") {
    const { invitations, assignments, polls = true } = value;
    if ([invitations, assignments, polls].some(setting => typeof setting !== "boolean")) throw new Error("Choose notification preferences.");
    const preferences = { invitations, assignments, polls };
    deviceSave_(store, "preferences." + emailDigest_(email), JSON.stringify(preferences), "{}");
    return { preferences };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (action === "spaces-create") {
      if (!scheduleId_(value.id)) throw new Error("Invalid space ID.");
      const title = scheduleText_(value.title, 100);
      const key = SPACE_PREFIX + value.id;
      const current = store.getProperty(key);
      if (current) return spaceView_(store, JSON.parse(current), email);
      const space = { id: value.id, title, owner: email, members: [], invites: [], tasks: [], polls: [] };
      spaceSave_(store, space);
      return spaceView_(store, space, email);
    }
    const space = spaceGet_(store, value.id);
    if (action === "spaces-respond") {
      if (!space.invites.includes(email)) {
        if (value.accept === true && spaceRole_(space, email)) return spaceOverview_(store, email);
        throw new Error("This invitation is unavailable.");
      }
      if (typeof value.accept !== "boolean") throw new Error("Choose whether to join.");
      space.invites = space.invites.filter(invited => invited !== email);
      if (value.accept) space.members.push(email);
      spaceSave_(store, space);
      // The space's boards come with it, so its members need Projects.
      if (value.accept && projectBoards_(store.getProperties()).some(board => board.space === space.id)) projectInvite_(store, space.owner, space, [email]);
      if (value.accept) meetingSpaceJoined_(store, space, email);
      return spaceOverview_(store, email);
    }
    const role = spaceRequire_(space, email);
    if (["spaces-invite", "spaces-revoke", "spaces-remove-member"].includes(action)) {
      spaceRequire_(space, email, true);
      const target = typeof value.email === "string" ? value.email.trim().toLowerCase() : "";
      if (target.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(target) || target === space.owner) {
        throw new Error("Enter a member’s Google account email.");
      }
      if (action === "spaces-invite") {
        if (!space.members.includes(target) && !space.invites.includes(target)) space.invites.push(target);
      } else if (action === "spaces-revoke") {
        space.invites = space.invites.filter(invited => invited !== target);
      } else {
        space.members = space.members.filter(member => member !== target);
        for (const task of space.tasks) if (task.assignee === target) delete task.assignee;
      }
    } else if (action === "spaces-task-add") {
      if (!scheduleId_(value.taskId)) throw new Error("Invalid task ID.");
      if (space.tasks.some(task => task.id === value.taskId)) return spaceView_(store, space, email);
      const title = scheduleText_(value.title, 160);
      if (value.due && !scheduleDate_(value.due)) throw new Error("Choose a valid due date.");
      space.tasks.push({ id: value.taskId, title, done: false, ...(value.due ? { due: value.due } : {}) });
    } else if (["spaces-task-status", "spaces-task-assign", "spaces-task-due"].includes(action)) {
      const task = space.tasks.find(item => item.id === value.taskId);
      if (!task) throw new Error("This task is unavailable.");
      if (action === "spaces-task-status") {
        if (typeof value.done !== "boolean") throw new Error("Choose a completion status.");
        task.done = value.done;
      } else if (action === "spaces-task-due") {
        if (value.due && !scheduleDate_(value.due)) throw new Error("Choose a valid due date.");
        if (value.due) task.due = value.due;
        else delete task.due;
      } else {
        const target = value.email;
        if (role !== "owner" && (target !== email || (task.assignee && task.assignee !== email))) {
          throw new Error("You can only claim unassigned tasks.");
        }
        if (target && !spaceRole_(space, target)) throw new Error("Choose a current member.");
        if (target) task.assignee = target;
        else delete task.assignee;
      }
    } else if (action === "spaces-grocery-add") {
      if (!scheduleId_(value.groceryId)) throw new Error("Choose a grocery item.");
      groceryAdd_(space, [{ id: value.groceryId, title: value.title, category: value.category || "Other", quantity: value.quantity }]);
    } else if (["spaces-grocery-update", "spaces-grocery-remove"].includes(action)) {
      const item = (space.groceries || []).find(entry => entry.id === value.groceryId);
      if (!item) throw new Error("This grocery item is unavailable.");
      if (action === "spaces-grocery-remove") space.groceries = space.groceries.filter(entry => entry !== item);
      else if (typeof value.done === "boolean") item.done = value.done;
      else item.quantity = calendarText_(value.quantity || "", 40);
    } else if (action === "spaces-note") {
      if (!scheduleId_(value.noteId)) throw new Error("Choose a note.");
      if (!Array.isArray(space.notes)) space.notes = [];
      const note = space.notes.find(item => item.id === value.noteId);
      if (note && role !== "owner" && note.author !== email) throw new Error("Only the author or owner can edit this note.");
      if (note && note.revision !== value.revision) {
        if (!value.revision && note.author === email) return spaceView_(store, space, email);
        throw new Error("This note changed. Reload before editing.");
      }
      const title = scheduleText_(value.title, 160);
      const body = calendarText_(value.body, 650);
      const updated = { id: value.noteId, title, body, author: note?.author || email, revision: Utilities.getUuid() };
      if (note) Object.assign(note, updated);
      else space.notes.push(updated);
    } else if (action === "spaces-message") {
      if (!scheduleId_(value.messageId)) throw new Error("Invalid message ID.");
      const body = scheduleText_(value.body, 400);
      if (!space.messages) space.messages = [];
      if (space.messages.some(message => message.id === value.messageId)) return spaceView_(store, space, email);
      space.messages.push({ id: value.messageId, body, from: email, sentAt: Date.now() });
    } else if (["spaces-guest-create", "spaces-guest-revoke"].includes(action)) {
      spaceRequire_(space, email, true);
      if (!space.polls.includes(value.pollId)) throw new Error("This poll is unavailable.");
      const key = "schedule." + value.pollId;
      const poll = JSON.parse(store.getProperty(key));
      if (action === "spaces-guest-create") {
        if (!poll.guestKey) poll.guestKey = Utilities.getUuid();
      } else delete poll.guestKey;
      store.setProperty(key, JSON.stringify(poll));
      return spaceView_(store, space, email);
    } else throw new Error("Unknown Group Spaces action.");
    spaceSave_(store, space);
    return spaceView_(store, space, email);
  } finally {
    lock.releaseLock();
  }
}

function spaceSearch_(store, email, { query, scope = "all", type = "all", status = "all", day = "" }) {
  const term = scheduleText_(query, 100).toLowerCase();
  const records = store.getProperties();
  const items = [];
  function add(item, text = "", done) {
    if ((type !== "all" && type !== item.type) || (day && day !== item.day) ||
        (status === "open" && done !== false) || (status === "completed" && done !== true)) return;
    if ((item.title + "\n" + text).toLowerCase().includes(term)) items.push(item);
  }
  if (scope === "personal" || scope === "all") {
    const personalNotes = platformCanUse_(email, "planning") ? planningItems_(records, email) : [];
    for (const note of personalNotes.filter(item => item.kind === "note" && !item.archived)) {
      add({ id: note.id, title: note.title, type: "Note", scope: "Personal" }, note.body + "\n" + note.tag);
    }
    const personalTasks = platformCanUse_(email, "checklist") ? readChecklist_(store, checklistKey_(email)) : [];
    for (const task of personalTasks) {
      add({ id: task.id, title: task.title, type: "Task", day: task.due, scope: "Personal" }, "", task.done);
    }
    let schoolWork = [];
    try { if (platformCanUse_(email, "school")) schoolWork = schoolWork_(email); } catch { /* Search the other apps. */ }
    for (const work of schoolWork) {
      add({ id: work.id, classId: work.classId, title: work.title, type: "School", day: work.due, scope: work.className },
        work.notes + "\n" + work.className, work.done);
    }
    const personalMessages = platformCanUse_(email, "messaging") ? readInbox_(store, inboxKey_(email.toLowerCase())) : [];
    for (const message of personalMessages) {
      add({ id: message.id, title: message.body.slice(0, 120), type: "Message", scope: "Personal",
        day: Utilities.formatDate(new Date(message.sentAt), "America/Denver", "yyyy-MM-dd") }, message.body + "\n" + message.from);
    }
    const prefix = calendarPrefix_(email);
    const personalEvents = platformCanUse_(email, "cal") ? Object.entries(records) : [];
    for (const [key, value] of personalEvents) {
      if (!key.startsWith(prefix)) continue;
      const event = JSON.parse(value);
      add({ id: event.id, title: event.title, type: "Event", day: event.start.slice(0, 10), scope: "Personal" },
        event.location + "\n" + event.notes);
    }
  }
  for (const { board, space, cards } of projectVisibleElsewhere_(records, email)) {
    if (scope !== "all" && scope !== (space ? space.id : "personal")) continue;
    const where = space ? space.title : "Personal";
    add({ id: board.id, title: board.title, type: "Project", scope: where });
    for (const card of cards) {
      add({ id: card.id, projectId: board.id, title: card.title, type: "Card", day: card.due, scope: board.title + " · " + where },
        [card.details, ...(card.checks || []).map(check => check.title)].join("\n"), projectDone_(board, card));
    }
  }
  for (const { place, meeting } of meetingVisibleElsewhere_(email)) {
    if (scope !== "all" && scope !== (place.space ? place.space.id : "personal")) continue;
    add({ id: meeting.id, title: meeting.title, type: "Meeting", day: meeting.day, scope: place.space ? place.space.title : "Personal" }, meetingText_(meeting));
  }
  for (const space of (platformCanUse_(email, "spaces") ? spaceSpaces_(records) : [])) {
    if (!spaceRole_(space, email) || (scope !== "all" && scope !== space.id)) continue;
    add({ id: space.id, title: space.title, type: "Space", scope: "Shared" });
    for (const task of space.tasks) {
      add({ id: task.id, title: task.title, type: "Task", day: task.due, scope: space.title, spaceId: space.id }, "", task.done);
    }
    for (const message of space.messages || []) {
      add({ id: message.id, title: message.body.slice(0, 120), type: "Message", scope: space.title, spaceId: space.id,
        day: Utilities.formatDate(new Date(message.sentAt), "America/Denver", "yyyy-MM-dd") },
        message.body + "\n" + message.from);
    }
    for (const note of space.notes || []) {
      add({ id: note.id, title: note.title, type: "Note", scope: space.title, spaceId: space.id }, note.body);
    }
    for (const poll of spacePolls_(store, space, spaceRole_(space, email))) {
      add({ id: poll.id, title: poll.title, type: "Poll", day: poll.confirmed?.day, scope: space.title, spaceId: space.id });
      if (poll.event) add({ id: poll.id, title: poll.event.title, type: "Event",
        day: poll.event.start.slice(0, 10), scope: space.title, spaceId: space.id });
    }
  }
  return items.slice(0, 50);
}
