const vm = require("node:vm"), fs = require("node:fs"), crypto = require("node:crypto"), assert = require("node:assert/strict");
const records = new Map();
const cache = new Map();
const localTime = (date, timeZone, separator) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day + separator + parts.hour + ":" + parts.minute;
};
const legacy = new Map([["checklist.v1", '[{"id":"a","title":"Existing task","done":false}]']]);
const properties = map => ({
  getProperty: key => map.get(key),
  setProperty: (key, value) => map.set(key, value),
  setProperties: entries => Object.entries(entries).forEach(([key, value]) => map.set(key, value)),
  deleteProperty: key => map.delete(key),
  getProperties: () => Object.fromEntries(map)
});
const context = vm.createContext({
  isChecklistApi_: () => true,
  Session: { getEffectiveUser: () => ({ getEmail: () => "owner@example.com" }) },
  PropertiesService: { getScriptProperties: () => properties(records), getUserProperties: () => properties(legacy) },
  CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: {
    formatDate: (date, timeZone, pattern) => {
      const formatted = localTime(date, timeZone, pattern.includes("'T'") ? "T" : " ");
      return pattern === "yyyy-MM-dd" ? formatted.slice(0, 10) : formatted;
    },
    parseDate: (value, timeZone) => {
      const wallClock = Date.parse(value.replace(" ", "T") + "Z");
      const offset = Date.parse(localTime(new Date(wallClock), timeZone, "T") + "Z") - wallClock;
      return new Date(wallClock - offset);
    },
    getUuid: () => crypto.randomUUID(),
    base64EncodeWebSafe: value => Buffer.from(value).toString("base64url"),
    base64DecodeWebSafe: value => Buffer.from(value, "base64url"),
    computeHmacSha256Signature: (value, key) => crypto.createHmac("sha256", key).update(value).digest(),
    DigestAlgorithm: { SHA_256: "sha256" },
    computeDigest: (algorithm, value) => Array.from(crypto.createHash(algorithm).update(value).digest()),
    newBlob: value => ({ getDataAsString: () => Buffer.from(value).toString(), getBytes: () => Buffer.from(value) })
  },
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: value => ({ setMimeType: () => JSON.parse(value) }) }
});
for (const file of ["ChecklistStore.js", "ChecklistAdmin.js", "Messaging.js", "Schedule.js", "Calendar.js", "Spaces.js", "Planning.js", "Everyday.js", "Files.js", "PlatformAdmin.js", "Motivation.js", "Sessions.js"]) {
  vm.runInContext(fs.readFileSync("apps-script/" + file, "utf8"), context);
}
const verifier = crypto.randomBytes(32).toString("hex");
const state = crypto.createHash("sha256").update(verifier).digest("hex");
const ticket = context.issueTicket_("one@example.com", "checklist", state);
const call = payload => context.doPost({ postData: { contents: JSON.stringify({ app: "checklist", ...payload }) } });
assert.match(call({ action: "list" }).error, /Sign in/);
assert.match(call({ token: ticket, action: "list" }).error, /Finish/);
assert.match(call({ token: ticket, action: "exchange", verifier: "0".repeat(64) }).error, /Start sign-in/);
assert.match(call({ token: ticket, action: "exchange", verifier, app: "login" }).error, /Sign in/);
const session = call({ token: ticket, action: "exchange", verifier }).token;
assert.equal(call({ token: session, action: "list" }).tasks[0].title, "Existing task");
assert.equal(call({ token: session, action: "complete", value: "a" }).tasks[0].done, true);
legacy.clear();
const signIn = (email, app = "checklist") => {
  const ticket = context.issueTicket_(email, app, state);
  return call({ token: ticket, app, action: "exchange", verifier });
};
const other = signIn("other@example.com").token;
assert.equal(call({ token: other, action: "list" }).tasks.length, 0);
assert.match(call({ token: other, action: "remove", value: "a" }).error, /removed/);
const expired = context.signSession_({ email: "one@example.com", app: "checklist", expires: Date.now() - 1 });
assert.match(call({ token: expired, action: "list" }).error, /Sign in/);
assert.match(call({ token: session.slice(0, -1) + (session.endsWith("A") ? "B" : "A"), action: "list" }).error, /Sign in/);
const login = context.issueTicket_("one@example.com", "login", state);
const portal = call({ token: login, action: "exchange", verifier, app: "login" });
assert.equal(portal.email, "one@example.com");
assert.match(call({ token: login, action: "list", app: "login" }).error, /Finish/);
assert.equal(call({ token: portal.token, action: "list", app: "login" }).tasks[0].done, true);
assert.equal(call({ token: portal.token, action: "reopen", app: "login", value: "a" }).tasks[0].done, false);
assert.equal(call({ token: session, action: "list" }).tasks[0].done, false);
assert.match(call({ token: portal.token, action: "list" }).error, /Sign in/);
const target = { email: "other@example.com", task: "Admin task" };
assert.match(call({ token: session, action: "admin-users" }).error, /Administrator/);
assert.match(call({ token: session, action: "admin-add", value: target }).error, /Administrator/);
const owner = signIn("owner@example.com");
assert.equal(owner.admin, true);
const ownerPortal = signIn("owner@example.com", "login");
assert.match(call({ token: ownerPortal.token, app: "login", action: "admin-users" }).error, /Administrator/);
context.isChecklistApi_ = () => false;
assert.match(call({ token: owner.token, action: "admin-users" }).error, /checklist site/);
context.isChecklistApi_ = () => true;
const roster = () => call({ token: owner.token, action: "admin-users" }).accounts;
assert.equal(roster().find(account => account.email === target.email).active, true);
assert.ok(roster().find(account => account.email === target.email).lastSignIn > 0);
const adminTask = call({ token: owner.token, action: "admin-add", value: target }).tasks[0];
assert.equal(adminTask.admin, true);
assert.equal(call({ token: other, action: "list" }).tasks[0].title, target.task);
assert.equal(call({ token: session, action: "list" }).tasks[0].id, "a");
assert.equal(call({ token: owner.token, action: "admin-remove", value: { ...target, task: adminTask.id } }).tasks.length, 0);
assert.equal(call({ token: other, action: "list" }).removals[0].admin, true);
assert.equal(call({ token: other, action: "acknowledge", value: adminTask.id }).removals.length, 0);
assert.equal(call({ token: other, action: "list" }).removals.length, 0);
const personal = call({ token: other, action: "add", value: "Personal task" }).tasks[0];
assert.equal(Boolean(personal.admin), false);
assert.equal(call({ token: other, action: "remove", value: personal.id }).removals[0].admin, false);
assert.deepEqual(call({ token: other, action: "signout" }), {});
assert.equal(roster().find(account => account.email === target.email).active, false);
assert.match(call({ token: other, action: "list" }).error, /Sign in/);
const dormantKey = [...records.keys()].find(key => key.startsWith("checklist.activity.") && JSON.parse(records.get(key)).email === "one@example.com");
const dormant = JSON.parse(records.get(dormantKey));
for (const active of Object.values(dormant.sessions)) active.seen -= 151000;
records.set(dormantKey, JSON.stringify(dormant));
assert.equal(roster().find(account => account.email === dormant.email).active, false);
assert.equal(roster().find(account => account.email === dormant.email).lastSignIn, dormant.lastSignIn);
console.log("Passed: session security, task migration, admin permissions, account isolation, attribution, acknowledgement, presence and sign-out.");

const to = "first-login@example.com";
const body = "<b>Plain text</b>";
const sendMessage = (value, token = portal.token) =>
  call({ app: "login", action: "messages-send", token, value });
assert.match(sendMessage({ to, body }, "").error, /Sign in/);
assert.match(sendMessage({ to: "bad address", body }).error, /email/);
assert.match(sendMessage({ to, body: "x".repeat(401) }).error, /400/);
assert.deepEqual(sendMessage({ to: "FIRST-LOGIN@example.com", body, from: "forged@example.com" }), {});
assert.match(sendMessage({ to, body }).error, /Wait/);
const newRecipient = signIn(to, "messaging");
const inbox = (token, action = "messages-list", value, app = "messaging") =>
  call({ app, action, token, value });
assert.equal(inbox(newRecipient.token, "account").email, to);
const message = inbox(newRecipient.token).messages[0];
assert.equal(message.from, "one@example.com");
assert.equal(message.body, body);
const stranger = signIn("stranger@example.com", "messaging").token;
assert.deepEqual(inbox(stranger, "messages-delete", message.id).messages, []);
assert.match(inbox(newRecipient.token, "messages-list", undefined, "login").error, /Sign in/);
const recipientPortal = signIn(to, "login").token;
assert.equal(inbox(recipientPortal, "messages-list", undefined, "login").messages[0].id, message.id);
const fromMessage = { id: crypto.randomUUID(), messageId: message.id, title: "Follow up", due: "2026-12-08" };
assert.match(inbox(stranger, "messages-task", fromMessage).error, /Message/);
assert.equal(inbox(newRecipient.token, "messages-task", fromMessage).tasks[0].messageId, message.id);
assert.equal(inbox(newRecipient.token, "messages-task", fromMessage).tasks.length, 1);
const linkedScheduler = signIn(to, "schedule").token;
const linkedPoll = call({ app: "schedule", token: linkedScheduler, action: "poll-create", value: {
  messageId: message.id, title: "Follow up together", dates: ["2026-12-08"], start: 18, end: 20, zone: "UTC"
} });
assert.equal(inbox(newRecipient.token).messages[0].pollId, linkedPoll.id);
assert.equal(call({ app: "schedule", action: "poll-read", value: { id: linkedPoll.id } }).messageId, undefined);
assert.deepEqual(inbox(newRecipient.token, "messages-delete", message.id).messages, []);
assert.deepEqual(inbox(newRecipient.token, "signout"), {});
assert.match(inbox(newRecipient.token).error, /Sign in/);
console.log("Passed: authenticated messaging, delivery before first sign-in, shared inbox, rate limiting, isolation, deletion and sign-out.");

const schedule = (action, value, token) => call({ app: "schedule", action, value, token });
const draft = { title: "Team meetup", dates: ["2026-12-09", "2026-12-08"], start: 18, end: 20, zone: "America/Denver" };
assert.match(schedule("poll-create", draft).error, /Sign in/);
assert.match(schedule("poll-create", draft, newRecipient.token).error, /Sign in/);
const scheduler = signIn("organizer@example.com", "schedule").token;
assert.equal(schedule("account", undefined, scheduler).email, "organizer@example.com");
assert.match(schedule("poll-create", { ...draft, dates: ["2026-02-30"] }, scheduler).error, /dates/);
const { id } = schedule("poll-create", draft, scheduler);
const key = crypto.randomUUID();
assert.deepEqual(schedule("poll-read", { id }).dates, ["2026-12-08", "2026-12-09"]);
assert.match(schedule("poll-submit", { id, key, slots: "111" }).error, /availability/);
assert.deepEqual(schedule("poll-submit", { id, key, slots: "0101" }).poll.counts, [0, 1, 0, 1]);
assert.deepEqual(schedule("poll-submit", { id, key: crypto.randomUUID(), slots: "1100" }).poll.counts, [1, 2, 0, 1]);
const edited = schedule("poll-submit", { id, key, slots: "0011" }).poll;
assert.equal(edited.responses, 2);
assert.deepEqual(edited.counts, [1, 1, 1, 1]);
assert.deepEqual(schedule("poll-read", { id }), edited);
assert.ok(!JSON.stringify(edited).includes(key));
console.log("Passed: schedule account requirement, guest voting, response edits, private response keys and group totals.");

const calToken = signIn("one@example.com", "cal").token;
const calOther = signIn("other@example.com", "cal").token;
const cal = (action, value, token = calToken, app = "cal") => call({ app, action, value, token });
const month = { from: "2026-11-30", to: "2027-01-10" };
const event = { id: crypto.randomUUID(), revision: null, title: "Study group", allDay: false,
  start: "2026-12-05T23:00", end: "2026-12-06T00:00", location: "Library", notes: "Bring notes" };
assert.equal(cal("account").email, "one@example.com");
assert.match(cal("calendar-list", month, "").error, /Sign in/);
assert.match(cal("calendar-list", month, portal.token).error, /Sign in/);
assert.match(cal("calendar-list", { from: "2026-02-30", to: "2026-03-10" }).error, /range/);
assert.match(cal("calendar-save", { ...event, end: event.start }).error, /end/);
const saved = cal("calendar-save", event).event;
assert.deepEqual(cal("calendar-save", event).event, saved);
assert.equal(cal("calendar-list", month).events[0].notes, "Bring notes");
assert.deepEqual(cal("calendar-list", month, portal.token, "login").events, [saved]);
assert.deepEqual(cal("calendar-list", month, calOther).events, []);
assert.deepEqual(cal("calendar-save", event, portal.token, "login").event, saved);
assert.deepEqual(cal("calendar-list", { from: "2026-12-06", to: "2026-12-06" }).events, []);
assert.match(cal("calendar-save", { ...event, title: "Stale change" }).error, /changed/);
assert.match(cal("calendar-save", { ...saved, title: "Other account" }, calOther).error, /changed/);
const changed = cal("calendar-save", { ...saved, allDay: true, start: "2026-12-05", end: "2026-12-08" }).event;
assert.deepEqual(cal("calendar-list", { from: "2026-12-08", to: "2026-12-08" }).events, [changed]);
assert.match(cal("calendar-delete", saved).error, /changed/);
assert.equal(cal("calendar-delete", changed, calOther).deleted, true);
assert.deepEqual(cal("calendar-list", month).events, [changed]);
assert.equal(cal("calendar-delete", changed).deleted, true);
assert.equal(cal("calendar-delete", changed).deleted, true);
assert.deepEqual(cal("calendar-list", month).events, []);
console.log("Passed: calendar authentication, account isolation, dashboard access, range boundaries, and event lifecycle.");

const range = { from: "2026-12-08", to: "2026-12-09" };
const quickTask = { id: crypto.randomUUID(), title: "Prepare agenda", due: range.from };
const loginAction = (action, value) => call({ app: "login", token: portal.token, action, value });
assert.equal(loginAction("add", quickTask).tasks.filter(task => task.id === quickTask.id).length, 1);
assert.equal(loginAction("add", quickTask).tasks.filter(task => task.id === quickTask.id).length, 1);
assert.deepEqual(cal("calendar-list", range).tasks, [{ ...quickTask, done: false }]);
assert.deepEqual(cal("calendar-list", range, calOther).tasks, []);
call({ token: session, action: "complete", value: quickTask.id });
assert.equal(cal("calendar-list", range).tasks[0].done, true);
assert.equal(loginAction("list").tasks.find(task => task.id === quickTask.id).done, true);
assert.match(loginAction("due", { id: quickTask.id, due: "2026-02-30" }).error, /due date/);
loginAction("due", { id: quickTask.id, due: "2026-12-11" });
assert.deepEqual(cal("calendar-list", range).tasks, []);

const slot = { id: linkedPoll.id, day: range.from, slot: 18 };
assert.match(schedule("poll-confirm", slot, scheduler).error, /organizer/);
assert.match(schedule("poll-confirm", { ...slot, slot: 20 }, linkedScheduler).error, /slot/);
assert.equal(schedule("poll-manage", { id: linkedPoll.id }, linkedScheduler).messageId, message.id);
const confirmed = schedule("poll-confirm", slot, linkedScheduler).poll;
assert.deepEqual(schedule("poll-confirm", { ...slot, slot: 19 }, linkedScheduler).poll, confirmed);
assert.deepEqual(schedule("poll-read", { id: linkedPoll.id }), confirmed);
assert.match(schedule("poll-submit", { id: linkedPoll.id, slots: "11", key }, null).error, /closed/);
const organizerCal = signIn(to, "cal").token;
const [plan] = cal("calendar-list", range, organizerCal).events;
assert.equal(cal("calendar-list", range, organizerCal).events.length, 1);
assert.equal(plan.pollId, linkedPoll.id);
assert.equal(plan.start, "2026-12-08T02:00");
assert.equal(plan.end, "2026-12-08T02:30");
assert.deepEqual(cal("calendar-get", { id: plan.id }, organizerCal).event, plan);
assert.match(cal("calendar-get", { id: plan.id }, calOther).error, /unavailable/);
console.log("Passed: Phase 1 linked tasks, date changes, private source records, and single-event poll confirmation.");

const ownerLogin = signIn("space-owner@example.com", "login").token;
const memberEmail = "space-member@example.com";
const memberLogin = signIn(memberEmail, "login").token;
const ownerSchedule = signIn("space-owner@example.com", "schedule").token;
const memberSchedule = signIn(memberEmail, "schedule").token;
const spaces = (token, action, value) => call({ token, app: "login", action: "spaces-" + action, value });
const spaceId = crypto.randomUUID();
const group = { id: spaceId, title: "December project" };
const member = { id: spaceId, email: memberEmail };
const sharedTask = { id: spaceId, taskId: crypto.randomUUID(), title: "December project supplies", due: range.from };
assert.equal(spaces(ownerLogin, "create", group).role, "owner");
assert.match(spaces(memberLogin, "get", group).error, /access/);
assert.deepEqual(spaces(memberLogin, "search", { query: "December project" }).items, []);
assert.equal(spaces(ownerLogin, "invite", member).invites.length, 1);
assert.deepEqual(spaces(memberLogin, "list").invitations, [group]);
assert.match(spaces(memberLogin, "get", group).error, /access/);
assert.deepEqual(spaces(memberLogin, "respond", { id: spaceId, accept: true }).spaces, [group]);
assert.match(spaces(memberLogin, "invite", { id: spaceId, email: "third@example.com" }).error, /access/);
assert.equal(spaces(ownerLogin, "task-add", sharedTask).tasks.length, 1);
assert.equal(spaces(ownerLogin, "task-add", sharedTask).tasks.length, 1);
assert.equal(spaces(memberLogin, "task-assign", { ...sharedTask, email: memberEmail }).tasks[0].assignee, memberEmail);
assert.equal(spaces(memberLogin, "list").assignments[0].id, sharedTask.taskId);
assert.equal(spaces(memberLogin, "task-status", { ...sharedTask, done: true }).tasks[0].done, true);
assert.deepEqual(spaces(memberLogin, "list").assignments, []);
assert.equal(spaces(memberLogin, "search", { query: "supplies", status: "completed", scope: spaceId }).items[0].id, sharedTask.taskId);
assert.deepEqual(spaces(memberLogin, "search", { query: "supplies", scope: "personal" }).items, []);
assert.deepEqual(spaces(memberLogin, "preferences", { invitations: false, assignments: true }).preferences,
  { invitations: false, assignments: true, polls: true });
const groupMessage = { id: spaceId, messageId: crypto.randomUUID(), body: "Meet at the library" };
assert.equal(spaces(ownerLogin, "message", groupMessage).messages.length, 1);
assert.equal(spaces(memberLogin, "search", { query: "library", type: "Message" }).items[0].id, groupMessage.messageId);

assert.match(schedule("poll-create", { ...draft, spaceId }, scheduler).error, /access/);
const groupPoll = schedule("poll-create", { ...draft, spaceId }, ownerSchedule).id;
const groupPollInput = { id: groupPoll };
assert.match(schedule("poll-read", groupPollInput).error, /unavailable/);
assert.equal(schedule("poll-read", groupPollInput, memberSchedule).shared, true);
assert.equal(spaces(memberLogin, "list").polls[0].id, groupPoll);
assert.equal(schedule("poll-submit", { id: groupPoll, key: crypto.randomUUID(), slots: "0011" }, memberSchedule).poll.responses, 1);
assert.deepEqual(spaces(memberLogin, "list").polls, []);
assert.equal(schedule("poll-read", groupPollInput, memberSchedule).mySlots, "0011");
assert.match(spaces(memberLogin, "guest-create", { id: spaceId, pollId: groupPoll }).error, /access/);
const guest = spaces(ownerLogin, "guest-create", { id: spaceId, pollId: groupPoll }).polls[0].guestKey;
const guestPoll = schedule("poll-read", { id: groupPoll, guest });
assert.equal(guestPoll.shared, true);
assert.equal(guestPoll.guestKey, undefined);
assert.equal(guestPoll.spaceId, undefined);
assert.equal(schedule("poll-submit", { id: groupPoll, guest, key: crypto.randomUUID(), slots: "1100" }).poll.responses, 2);
assert.match(spaces(undefined, "get", group).error, /Sign in/);
const confirmedGroup = schedule("poll-confirm", { id: groupPoll, day: range.from, slot: 18 }, ownerSchedule).poll;
assert.equal(confirmedGroup.event, undefined);
assert.equal(spaces(memberLogin, "get", group).polls[0].event.id, groupPoll);
assert.equal(spaces(memberLogin, "search", { query: draft.title, type: "Event" }).items[0].id, groupPoll);
spaces(ownerLogin, "guest-revoke", { id: spaceId, pollId: groupPoll });
assert.match(schedule("poll-read", { id: groupPoll, guest }).error, /unavailable/);
spaces(ownerLogin, "remove-member", member);
assert.match(spaces(memberLogin, "get", group).error, /access/);
assert.match(schedule("poll-read", groupPollInput, memberSchedule).error, /unavailable/);
assert.deepEqual(spaces(memberLogin, "search", { query: "December project" }).items, []);
assert.deepEqual(spaces(memberLogin, "search", { query: "library" }).items, []);
assert.deepEqual(spaces(memberLogin, "list").spaces, []);
assert.equal(spaces(memberLogin, "list").preferences.invitations, false);
console.log("Passed: Phase 2 owner, member and guest permissions, shared tasks and events, scoped search, preferences and revocation.");

const planAction = (action, value, token = ownerLogin) => call({ app: "login", token, action: "planning-" + action, value });
const note = { id: crypto.randomUUID(), kind: "note", title: "Weekly reset notes", body: "Review winter plans", tag: "weekly" };
assert.equal(planAction("save", note).item.id, note.id);
assert.deepEqual(planAction("list", undefined, memberLogin).items, []);
assert.deepEqual(spaces(memberLogin, "search", { query: "winter plans" }).items, []);
assert.equal(spaces(ownerLogin, "search", { query: "winter plans", type: "Note" }).items[0].id, note.id);
const noteTask = { id: note.id, taskId: crypto.randomUUID(), title: "Review winter plans" };
assert.equal(planAction("note-task", noteTask).item.link.id, noteTask.taskId);
assert.equal(planAction("note-task", noteTask).task.id, noteTask.taskId);
assert.match(planAction("note-task", noteTask, memberLogin).error, /unavailable/);
planAction("archive", { id: note.id, archived: true });
assert.deepEqual(spaces(ownerLogin, "search", { query: "winter plans", type: "Note" }).items, []);
const groupNote = { id: spaceId, noteId: crypto.randomUUID(), title: "Shared winter plans", body: "Private to group" };
assert.equal(spaces(ownerLogin, "note", groupNote).notes.length, 1);
assert.deepEqual(spaces(memberLogin, "search", { query: groupNote.title }).items, []);
spaces(ownerLogin, "invite", member);
spaces(memberLogin, "respond", { id: spaceId, accept: true });
assert.equal(spaces(memberLogin, "search", { query: groupNote.title }).items[0].id, groupNote.noteId);
assert.match(spaces(memberLogin, "note", { ...groupNote, title: "Changed" }).error, /author or owner/);
const today = planAction("list").today;
const shiftDay = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
const routine = { id: crypto.randomUUID(), kind: "routine", title: "Weekly reset", day: shiftDay(today, -7), every: 7, lead: 1, mode: "fixed" };
planAction("save", routine);
assert.equal(planAction("snooze", { id: routine.id, day: routine.day }).item.day, routine.day);
assert.equal(planAction("complete", { id: routine.id, day: routine.day }).item.day, today);
assert.match(planAction("complete", { id: routine.id, day: routine.day }).error, /current occurrence/);
const secondReset = planAction("complete", { id: routine.id, day: today }).item;
assert.deepEqual(secondReset.history.map(item => item.day), [today, routine.day]);
assert.equal(secondReset.day, shiftDay(today, 7));
const completion = { ...routine, id: crypto.randomUUID(), mode: "completion" };
planAction("save", completion);
assert.equal(planAction("complete", { id: completion.id, day: completion.day }).item.day, shiftDay(today, 7));
const firstList = { id: crypto.randomUUID(), title: "Reset 1", template: "weekly" };
const secondList = { ...firstList, id: crypto.randomUUID(), title: "Reset 2" };
assert.equal(planAction("template", firstList).lists.length, 1);
assert.equal(planAction("template", firstList).lists.length, 1);
const lists = planAction("template", secondList).lists;
const checked = planAction("template-status", { id: firstList.id, taskId: lists[0].tasks[0].id, done: true }).lists;
assert.equal(checked[0].tasks[0].done, true);
assert.equal(checked[1].tasks[0].done, false);
console.log("Passed: Phase 3 private and shared notes, note-to-task links, two routine cycles, snooze, completion timing, and independent template checklists.");

const daily = (action, value, token = ownerLogin) => call({ app: "login", token, action: "everyday-" + action, value });
const bill = { id: crypto.randomUUID(), type: "bill", title: "Internet", day: "2027-01-31", amount: 6400, frequency: "monthly", lead: 3 };
assert.equal(daily("save", bill).item.day, bill.day);
const payment = { id: bill.id, entryId: crypto.randomUUID(), occurrence: bill.day, day: "2027-01-30", amount: 6300 };
assert.equal(daily("pay", payment).item.day, "2027-02-28");
assert.equal(daily("pay", payment).item.day, "2027-02-28");
assert.equal(daily("pay", { ...payment, entryId: crypto.randomUUID(), occurrence: "2027-02-28" }).item.day, "2027-03-31");
const entries = daily("list").items.filter(item => item.type === "payment");
assert.equal(entries.length, 2);
assert.equal(entries[0].estimate, 6400);
assert.equal(entries[0].amount, 6300);
assert.deepEqual(daily("list", undefined, memberLogin).items, []);
assert.match(daily("pay", payment, memberLogin).error, /unavailable/);
assert.equal(daily("list").preferences.showBillTitles, false);
assert.equal(daily("preferences", { showBillTitles: true }).showBillTitles, true);
assert.equal(daily("list", undefined, memberLogin).preferences.showBillTitles, false);
const goal = { id: crypto.randomUUID(), type: "goal", title: "Trip", amount: 10000 };
assert.equal(daily("save", goal).item.amount, 10000);
assert.equal(daily("contribute", { id: goal.id, entryId: crypto.randomUUID(), day: today, amount: 2500 }).item.id, goal.id);
const meal = { id: crypto.randomUUID(), type: "meal", title: "Pasta", day: today, ingredients: ["Pasta", "Tomatoes"] };
daily("save", meal);
const transfer = { id: meal.id, entryId: crypto.randomUUID(), spaceId, ingredients: ["Pasta"] };
assert.equal(daily("groceries", transfer).space.id, spaceId);
const grocery = spaces(memberLogin, "get", group).groceries[0];
assert.equal(grocery.title, "Pasta");
spaces(memberLogin, "grocery-update", { id: spaceId, groceryId: grocery.id, done: true });
daily("groceries", transfer);
assert.deepEqual(spaces(ownerLogin, "get", group).groceries.map(item => item.title), ["Pasta"]);
assert.match(daily("groceries", { ...transfer, entryId: crypto.randomUUID(), ingredients: ["Milk"] }).error, /ingredients/);
const maintenance = { id: crypto.randomUUID(), type: "maintenance", title: "Change filter", day: today,
  mode: "completion", every: 30, taskId: noteTask.taskId, reference: "Filter A" };
assert.equal(daily("save", maintenance).item.link.id, noteTask.taskId);
const doneMaintenance = { id: maintenance.id, entryId: crypto.randomUUID(), occurrence: maintenance.day };
assert.equal(daily("complete", doneMaintenance).item.day, shiftDay(today, 30));
assert.equal(daily("complete", doneMaintenance).item.day, shiftDay(today, 30));
assert.equal(daily("list").items.filter(item => item.type === "completion").length, 1);
console.log("Passed: Phase 4 bill rollover, private money and preferences, savings, shared ingredients, and maintenance history.");

const fileGrant = token => call({ app: "login", token, action: "files-grant" });
assert.match(fileGrant(ownerLogin).error, /configured/);
const signingKey = crypto.randomBytes(32).toString("hex");
records.set("files.gateway.signing-key", signingKey);
assert.match(fileGrant(undefined).error, /Sign in/);
const [payload, signature] = fileGrant(ownerLogin).grant.split(".");
assert.equal(crypto.createHmac("sha256", signingKey).update(payload).digest("base64url"), signature);
const grant = JSON.parse(Buffer.from(payload, "base64url").toString());
assert.equal(grant.aud, "cm-files");
assert.equal(grant.sub, crypto.createHash("sha256").update("space-owner@example.com").digest("hex"));
assert.ok(grant.exp > Date.now() && grant.exp <= Date.now() + 120000);
assert.notEqual(fileGrant(memberLogin).grant.split(".")[0], payload);
console.log("Passed: signed, expiring, account-specific Files grants.");

const switchApp = (app, token, target) => call({ app, token, action: "app-session", value: { target } });
const calendarFromHub = switchApp("login", portal.token, "cal");
assert.equal(calendarFromHub.email, portal.email);
assert.equal(cal("account", undefined, calendarFromHub.token).email, portal.email);
assert.match(call({ app: "checklist", token: calendarFromHub.token, action: "account" }).error, /Sign in/);
assert.match(switchApp("cal", calendarFromHub.token, "checklist").error, /Invalid app session/);
assert.match(switchApp("login", login, "cal").error, /Finish/);
assert.match(switchApp("schedule", scheduler, "login").error, /Invalid app session/);
const manualSchedule = call({ app: "schedule", token: context.issueTicket_("organizer@example.com", "schedule", state),
  action: "exchange", verifier, value: { share: true } });
assert.equal(context.verifySession_(manualSchedule.hubToken, "login").email, "organizer@example.com");
assert.equal(context.verifySession_(manualSchedule.hubToken, "login").expires, context.verifySession_(manualSchedule.token, "schedule").expires);
assert.equal(switchApp("login", ownerPortal.token, "checklist").admin, true);
loginAction("signout");
assert.match(switchApp("login", portal.token, "checklist").error, /Sign in/);
console.log("Passed: shared sign-in, app scopes, existing expiration, and signed-out token rejection.");

const invitedEmail = "new-calendar-user@example.com";
const calendarInvite = (token, action, value) => cal("calendar-invite-" + action, value, token);
const invitationEvent = { ...event, id: crypto.randomUUID(), title: "Planning session" };
const invitationSaved = cal("calendar-save", invitationEvent).event;
const inviteOptions = { eventId: invitationSaved.id, email: invitedEmail };
const invitation = calendarInvite(calToken, "add", inviteOptions).invites[0];
assert.deepEqual(calendarInvite(calToken, "add", inviteOptions).invites, [invitation]);
assert.match(calendarInvite(calOther, "accept", { id: invitation.id }).error, /unavailable/);
assert.match(calendarInvite(calOther, "add", inviteOptions).error, /Save your event/);
const invitedCalendar = signIn(invitedEmail, "cal").token;
assert.equal(calendarInvite(invitedCalendar, "inbox").invites[0].event.id, invitationSaved.id);
assert.deepEqual(cal("calendar-list", month, invitedCalendar).events, []);
const accepted = calendarInvite(invitedCalendar, "accept", { id: invitation.id }).event;
assert.equal(accepted.readOnly, true);
assert.deepEqual(calendarInvite(invitedCalendar, "accept", { id: invitation.id }).event, accepted);
assert.deepEqual(calendarInvite(invitedCalendar, "inbox").invites, []);
assert.deepEqual(cal("calendar-list", month, invitedCalendar).events, [accepted]);
assert.match(cal("calendar-save", { ...accepted, title: "Unauthorized edit" }, invitedCalendar).error, /changed/);
const editedInvitationEvent = cal("calendar-save", { ...invitationSaved, title: "Updated planning session" }).event;
const editNotice = calendarInvite(invitedCalendar, "inbox").updates[0];
assert.equal(editNotice.title, editedInvitationEvent.title);
assert.equal(editNotice.deleted, false);
assert.deepEqual(calendarInvite(calOther, "inbox").updates, []);
calendarInvite(invitedCalendar, "dismiss-update", editNotice);
assert.deepEqual(calendarInvite(invitedCalendar, "inbox").updates, []);
assert.equal(cal("calendar-get", { id: invitationSaved.id }, invitedCalendar).event.title, editedInvitationEvent.title);
assert.equal(calendarInvite(calToken, "list", inviteOptions).invites[0].accepted, true);
calendarInvite(calToken, "remove", { ...inviteOptions, id: invitation.id });
assert.deepEqual(cal("calendar-list", month, invitedCalendar).events, []);
assert.match(calendarInvite(invitedCalendar, "accept", { id: invitation.id }).error, /unavailable/);
const pendingCancellation = calendarInvite(calToken, "add", inviteOptions).invites[0];
assert.match(calendarInvite(calOther, "decline", { id: pendingCancellation.id }).error, /unavailable/);
assert.deepEqual(calendarInvite(invitedCalendar, "decline", { id: pendingCancellation.id }), {});
assert.deepEqual(calendarInvite(invitedCalendar, "inbox").invites, []);
assert.match(calendarInvite(invitedCalendar, "accept", { id: pendingCancellation.id }).error, /closed/);
assert.equal(calendarInvite(calToken, "inbox").notices[0].response, "declined");
calendarInvite(calToken, "remove", { ...inviteOptions, id: pendingCancellation.id });
const leaveInvite = calendarInvite(calToken, "add", inviteOptions).invites[0];
assert.equal(calendarInvite(invitedCalendar, "accept", { id: leaveInvite.id }).event.invitationId, leaveInvite.id);
assert.deepEqual(calendarInvite(invitedCalendar, "leave", { id: leaveInvite.id }), {});
assert.deepEqual(calendarInvite(invitedCalendar, "leave", { id: leaveInvite.id }), {});
assert.deepEqual(cal("calendar-list", month, invitedCalendar).events, []);
assert.equal(cal("calendar-get", { id: invitationSaved.id }, calToken).event.title, editedInvitationEvent.title);
assert.match(calendarInvite(invitedCalendar, "accept", { id: leaveInvite.id }).error, /closed/);
assert.equal(calendarInvite(calToken, "inbox").notices[0].response, "removed");
calendarInvite(invitedCalendar, "dismiss", { id: leaveInvite.id });
assert.equal(calendarInvite(calToken, "inbox").notices.length, 1);
calendarInvite(calToken, "dismiss", { id: leaveInvite.id });
assert.deepEqual(calendarInvite(calToken, "inbox").notices, []);
calendarInvite(calToken, "remove", { ...inviteOptions, id: leaveInvite.id });
const cancelledInvite = calendarInvite(calToken, "add", inviteOptions).invites[0];
cal("calendar-delete", editedInvitationEvent);
const deletionNotice = calendarInvite(invitedCalendar, "inbox").updates[0];
assert.equal(deletionNotice.id, cancelledInvite.id);
assert.equal(deletionNotice.deleted, true);
assert.equal(deletionNotice.event, null);
assert.deepEqual(calendarInvite(invitedCalendar, "inbox").invites, []);
assert.match(calendarInvite(invitedCalendar, "accept", { id: cancelledInvite.id }).error, /unavailable/);
calendarInvite(invitedCalendar, "dismiss-update", { ...deletionNotice, deleted: false });
assert.equal(calendarInvite(invitedCalendar, "inbox").updates.length, 1);
calendarInvite(invitedCalendar, "dismiss-update", deletionNotice);
assert.deepEqual(calendarInvite(invitedCalendar, "inbox").updates, []);
assert.match(calendarInvite(invitedCalendar, "accept", { id: pendingCancellation.id }).error, /unavailable/);
console.log("Passed: event invites before first sign-in, recipient-only acceptance, live event updates, and revocation.");
const platformOwner = signIn("owner@example.com", "login").token;
const managedEmail = "managed@example.com";
const managed = signIn(managedEmail).token;
const admin = (action, value) => call({ app: "login", token: platformOwner, action: "platform-admin-" + action, value });
assert.match(call({ app: "login", token: signIn(managedEmail, "login").token, action: "platform-admin-list" }).error, /Administrator/);
assert.ok(admin("list").accounts.some(account => account.email === managedEmail));
assert.deepEqual(admin("access", { email: managedEmail, banned: false, apps: ["checklist"] }), {});
assert.match(call({ token: managed, action: "list" }).error, /access/);
assert.deepEqual(admin("pause", { apps: ["schedule"] }), {});
assert.match(call({ app: "schedule", action: "poll-read" }).error, /temporarily/);
assert.deepEqual(admin("pause", { apps: [] }), {});
assert.deepEqual(admin("access", { email: managedEmail, banned: true, apps: [] }), {});
assert.match(call({ token: managed, action: "list" }).error, /blocked/);
assert.deepEqual(admin("access", { email: managedEmail, banned: false, apps: [] }), {});
assert.match(call({ token: managed, action: "list" }).error, /Sign in/);
const freshManaged = signIn(managedEmail).token;
call({ token: freshManaged, action: "add", value: { id: "private", title: "Private task" } });
assert.match(admin("delete", { email: managedEmail, confirm: "wrong" }).error, /confirm/);
assert.deepEqual(admin("delete", { email: managedEmail, confirm: managedEmail }), {});
assert.equal(records.has(context.checklistKey_(managedEmail)), false);
assert.match(signIn(managedEmail).error, /blocked/);
const themeEmail = "theme-user@example.com";
const themeLogin = signIn(themeEmail, "login").token;
const themeCal = signIn(themeEmail, "cal").token;
assert.equal(call({app:"login", token:themeLogin, action:"theme-get"}).theme, "light");
assert.equal(call({app:"login", token:themeLogin, action:"theme-save", value:{theme:"dark"}}).theme, "dark");
assert.equal(call({app:"cal", token:themeCal, action:"theme-get"}).theme, "dark");
assert.equal(call({app:"login", token:platformOwner, action:"theme-get"}).theme, "light");
assert.match(call({app:"login", token:themeLogin, action:"theme-save", value:{theme:"bad"}}).error, /Choose/);
const mailUser = "mail-user@example.com";
const ownerMailSession = signIn("owner@example.com", "email").token;
assert.equal(call({ app: "email", token: ownerMailSession, action: "account" }).email, "owner@example.com");
assert.match(signIn(mailUser, "email").error, /invite-only/);
assert.deepEqual(admin("access", { email: mailUser, banned: false, apps: [], emailInvited: true }), {});
const mailSession = signIn(mailUser, "email").token;
assert.equal(call({ app: "email", token: mailSession, action: "account" }).email, mailUser);
assert.match(call({ app: "email", token: mailSession, action: "list" }).error, /Invalid Email/);
assert.deepEqual(admin("access", { email: mailUser, banned: false, apps: [], emailInvited: false }), {});
assert.match(call({ app: "email", token: mailSession, action: "account" }).error, /invite-only/);
const motivationEmail = "motivation-user@example.com";
assert.match(signIn(motivationEmail, "motivation").error, /invite-only/);
assert.deepEqual(admin("access", { email: motivationEmail, banned: false, apps: [], motivationInvited: true }), {});
const motivationToken = signIn(motivationEmail, "motivation").token;
const motivation = (action, value) => call({ app: "motivation", token: motivationToken, action: "motivation-" + action, value });
assert.equal(motivation("goals", {daily: 5, weekly: 20, monthly: 80}).goals.daily, 5);
const motivationTask = {id: crypto.randomUUID(), title: "Clear desk", points: 5};
assert.equal(motivation("create", motivationTask).tasks.length, 1);
let claim = motivation("claim", { id: motivationTask.id, minutes: 2 }).tasks[0].claim;
const motivationKey = "motivation." + context.emailDigest_(motivationEmail);
const expiredMotivation = JSON.parse(records.get(motivationKey));
expiredMotivation.tasks[0].claim.until = Date.now() - 1;
records.set(motivationKey, JSON.stringify(expiredMotivation));
assert.match(motivation("complete", { id: motivationTask.id, claimId: claim.id }).error, /expired/);
assert.equal(motivation("list").tasks[0].claim, undefined);
claim = motivation("claim", { id: motivationTask.id, minutes: 2 }).tasks[0].claim;
const finishedMotivation = motivation("complete", { id: motivationTask.id, claimId: claim.id });
assert.deepEqual(Object.values(finishedMotivation.scores).map(score => score.points), [5, 5, 5]);
assert.equal(finishedMotivation.tasks.length, 0);
assert.match(motivation("complete", { id: motivationTask.id, claimId: claim.id }).error, /no longer/);
assert.deepEqual(admin("access", { email: motivationEmail, banned: false, apps: [], motivationInvited: false }), {});
assert.match(motivation("list").error, /invite-only/);
const ownerHub = signIn("owner@example.com", "login").token;
const hubAction = (action, value) => call({ app: "login", token: ownerHub, action, value });
for (const target of ["email", "motivation"]) {
  const shared = hubAction("app-session", { target });
  assert.equal(call({ app: target, token: shared.token, action: "account" }).email, "owner@example.com");
}
assert.deepEqual(hubAction("motivation-list").tasks, []);
const revokedHub = signIn(motivationEmail, "login").token;
assert.match(call({ app: "login", token: revokedHub, action: "app-session", value: { target: "motivation" } }).error, /invite-only/);
assert.match(call({ app: "login", token: revokedHub, action: "motivation-list" }).error, /invite-only/);
const delegate = "delegate@example.com";
assert.deepEqual(admin("role", {email: delegate, administrator: true}), {});
const delegateToken = signIn(delegate, "login").token;
const delegated = (action, value) => call({ app: "login", token: delegateToken, action: "platform-admin-" + action, value });
assert.equal(delegated("list").owner, false);
assert.match(delegated("role", {email:"peer@example.com",administrator:true}).error, /Only the owner/);
assert.match(delegated("audit").error, /Only the owner/);
assert.match(delegated("revoke", {email: "owner@example.com"}).error, /owner/);
assert.deepEqual(delegated("access", {email:"peer@example.com",banned:true,apps:[]}), {});
const delegateEntry = admin("audit").entries.find(entry => entry.actor === delegate && entry.target === "peer@example.com");
assert.equal(delegateEntry.details.banned, true);
assert.ok(admin("audit").entries.some(entry => entry.action === "Granted administrator access"));
assert.deepEqual(admin("role", { email: delegate, administrator: false }), {});
assert.match(delegated("list").error, /Administrator access/);
