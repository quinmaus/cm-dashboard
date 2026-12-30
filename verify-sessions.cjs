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
  CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) }) },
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
    // Google's version keeps the "=" padding.
    base64EncodeWebSafe: value => Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    base64DecodeWebSafe: value => Buffer.from(value, "base64url"),
    computeHmacSha256Signature: (value, key) => crypto.createHmac("sha256", key).update(value).digest(),
    DigestAlgorithm: { SHA_256: "sha256" },
    computeDigest: (algorithm, value) => Array.from(crypto.createHash(algorithm).update(value).digest()),
    newBlob: value => ({ getDataAsString: () => Buffer.from(value).toString(), getBytes: () => Buffer.from(value) })
  },
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: value => ({ setMimeType: () => JSON.parse(value) }) }
});
for (const file of ["Storage.js", "ChecklistStore.js", "ChecklistAdmin.js", "Messaging.js", "Schedule.js", "Calendar.js", "Spaces.js", "Projects.js", "Planning.js", "School.js", "Everyday.js", "Recipes.js", "Files.js", "PlatformAdmin.js", "Layout.js", "Palettes.js", "Announcements.js", "Suggestions.js", "Motivation.js", "Inventory.js", "Cars.js", "Checkout.js", "Resume.js", "Meetings.js", "Letters.js", "Flashcards.js", "Forms.js", "Drop.js", "Albums.js", "Kiosk.js", "Station.js", "Songs.js", "GuestBook.js", "Scoreboard.js", "Booth.js", "BoxOffice.js", "Shop.js", "Focus.js", "Countdowns.js", "Memories.js", "Sessions.js"]) {
  vm.runInContext(fs.readFileSync("apps-script/" + file, "utf8"), context);
}
// Stands in for the storage service (storage/worker.js). storage/test.mjs repeats these calls on the real one.
const cloud = new Map(), storageCalls = [];
// The same rules as isKey and isPrefix there.
const storageKeyRule = /^[\w.@=-]{1,300}$/, storagePrefixRule = /^[a-z]+\./;
let storageDown = false, webFetch;
Object.defineProperty(context, "UrlFetchApp", { configurable: true, set: value => { webFetch = value; }, get: () => ({ fetch(url, options) {
  if (url !== "https://storage.charlesmaus.com/") return webFetch.fetch(url, options);
  if (storageDown) throw new Error("Address unavailable");
  assert.match(options.headers.Authorization, /^Bearer [a-f0-9]{64}$/);
  const { get = [], list = [], set = {}, remove = [], removePrefix = [] } = JSON.parse(options.payload);
  if (![...get, ...remove, ...list, ...removePrefix, ...Object.keys(set)].every(key => storageKeyRule.test(key)) ||
      ![...list, ...removePrefix].every(prefix => storagePrefixRule.test(prefix))) return { getResponseCode: () => 400, getContentText: () => "" };
  for (const key of [...cloud.keys()]) if (remove.includes(key) || removePrefix.some(prefix => key.startsWith(prefix))) cloud.delete(key);
  for (const [key, value] of Object.entries(set)) cloud.set(key, value);
  const values = Object.fromEntries([...cloud].filter(([key]) => get.includes(key) || list.some(prefix => key.startsWith(prefix))));
  storageCalls.push({ payload: options.payload, values });
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ values }) };
} }) });
const verifier = crypto.randomBytes(32).toString("hex");
const state = crypto.createHash("sha256").update(verifier).digest("hex");
const fixtureApps = ["cal", "checklist", "messaging", "schedule", "files", "planning", "money", "spaces", "home", "recipes", "cars", "inventory", "checkout", "letters", "resume"];
function inviteFixture(email) {
  const key = context.platformUserKey_(email);
  const account = JSON.parse(records.get(key) || JSON.stringify({email}));
  for (const app of fixtureApps) account[app + "Invited"] ??= true;
  records.set(key, JSON.stringify(account));
}
inviteFixture("one@example.com");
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
const signIn = (email, app = "checklist", fixture = true) => {
  if (fixture && !records.has(context.platformUserKey_(email))) inviteFixture(email);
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
assert.equal(call({ app: "schedule", token: linkedScheduler, action: "poll-read", value: { id: linkedPoll.id } }).messageId, undefined);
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
assert.deepEqual(schedule("poll-read", { id }, scheduler).dates, ["2026-12-08", "2026-12-09"]);
assert.match(schedule("poll-submit", { id, key, slots: "111" }, scheduler).error, /availability/);
assert.deepEqual(schedule("poll-submit", { id, key, slots: "0101" }, scheduler).poll.counts, [0, 1, 0, 1]);
assert.deepEqual(schedule("poll-submit", { id, key: crypto.randomUUID(), slots: "1100" }, scheduler).poll.counts, [1, 2, 0, 1]);
const edited = schedule("poll-submit", { id, key, slots: "0011" }, scheduler).poll;
assert.equal(edited.responses, 2);
assert.deepEqual(edited.counts, [1, 1, 1, 1]);
assert.deepEqual(schedule("poll-read", { id }, scheduler), edited);
assert.ok(!JSON.stringify(edited).includes(key));
const linkOnly = schedule("poll-create", { ...draft, title: "Open poll" }, scheduler).id;
const visitorKey = crypto.randomUUID();
assert.equal(schedule("poll-read", { id: linkOnly }).title, "Open poll");
assert.deepEqual(schedule("poll-submit", { id: linkOnly, key: visitorKey, slots: "1000" }).poll.counts, [1, 0, 0, 0]);
const visitorEdit = schedule("poll-submit", { id: linkOnly, key: visitorKey, slots: "0100" }).poll;
assert.deepEqual([visitorEdit.responses, ...visitorEdit.counts], [1, 0, 1, 0, 0]);
assert.match(schedule("poll-confirm", { id: linkOnly, day: draft.dates[0], slot: 18 }).error, /Sign in/);
assert.match(schedule("poll-manage", { id: linkOnly }).error, /Sign in/);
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
const importedGoogleGuest = "google-calendar-guest@example.com";
const googleCalendarEvent = {
  googleId: "google-test-event", title: "Imported Google meeting", start: "2026-12-10", end: "2026-12-10",
  allDay: true, location: "", notes: "", guests: [importedGoogleGuest, importedGoogleGuest.toUpperCase()]
};
assert.match(cal("calendar-google-import", { ...googleCalendarEvent, guests: ["invalid"] }, calToken).error, /unsupported email/);
assert.equal(cal("calendar-google-import", googleCalendarEvent, calToken).imported, true);
assert.equal(cal("calendar-google-import", googleCalendarEvent, calToken).imported, false);
const googleGuestToken = signIn(importedGoogleGuest, "cal").token;
const googleGuestInvites = cal("calendar-invite-inbox", {}, googleGuestToken).invites;
assert.equal(googleGuestInvites.length, 1);
assert.equal(googleGuestInvites[0].event.title, googleCalendarEvent.title);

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
assert.deepEqual(schedule("poll-read", { id: linkedPoll.id }, linkedScheduler), confirmed);
assert.match(schedule("poll-submit", { id: linkedPoll.id, slots: "11", key }, scheduler).error, /closed/);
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
const guestPoll = schedule("poll-read", { id: groupPoll, guest }, scheduler);
assert.equal(guestPoll.shared, true);
assert.equal(guestPoll.guestKey, undefined);
assert.equal(guestPoll.spaceId, undefined);
assert.equal(schedule("poll-submit", { id: groupPoll, guest, key: crypto.randomUUID(), slots: "1100" }, scheduler).poll.responses, 2);
assert.equal(schedule("poll-read", { id: groupPoll, guest }).shared, true);
assert.equal(schedule("poll-submit", { id: groupPoll, guest, key: crypto.randomUUID(), slots: "1000" }).poll.responses, 3);
assert.match(schedule("poll-submit", { id: groupPoll, key: crypto.randomUUID(), slots: "1000" }).error, /unavailable/);
assert.match(schedule("poll-read", { id: groupPoll, guest: crypto.randomUUID() }).error, /unavailable/);
assert.match(spaces(undefined, "get", group).error, /Sign in/);
const confirmedGroup = schedule("poll-confirm", { id: groupPoll, day: range.from, slot: 18 }, ownerSchedule).poll;
assert.equal(confirmedGroup.event, undefined);
assert.equal(spaces(memberLogin, "get", group).polls[0].event.id, groupPoll);
assert.equal(spaces(memberLogin, "search", { query: draft.title, type: "Event" }).items[0].id, groupPoll);
spaces(ownerLogin, "guest-revoke", { id: spaceId, pollId: groupPoll });
assert.match(schedule("poll-read", { id: groupPoll, guest }, scheduler).error, /unavailable/);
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
const notesSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "planning" } });
const notesApp = (action, value) => call({ app: "planning", token: notesSession.token, action, value });
assert.equal(notesApp("account").email, "space-owner@example.com");
assert.ok(notesApp("planning-list").items.some(item => item.id === note.id));
assert.ok(Array.isArray(notesApp("planning-template-list", {}).lists));
assert.match(notesApp("list").error, /Invalid Notes/);
assert.match(notesApp("everyday-list").error, /Invalid Notes/);
const longNote = { id: crypto.randomUUID(), kind: "note", title: "Long note", body: "x".repeat(4000), tag: "" };
assert.equal(notesApp("planning-save", longNote).item.body.length, 4000);
assert.match(notesApp("planning-save", { ...longNote, id: crypto.randomUUID(), body: "x".repeat(4001) }).error, /4000/);
assert.equal(notesApp("planning-delete", { id: longNote.id }).deleted, longNote.id);
assert.ok(!notesApp("planning-list").items.some(item => item.id === longNote.id));
assert.match(call({ app: "planning", token: ownerLogin, action: "planning-list" }).error, /Sign in/);
assert.match(call({ app: "login", token: ownerLogin, action: "planning-save", value: { ...longNote, id: crypto.randomUUID() } }).error, /Invalid request/);
console.log("Passed: Notes & Routines app sessions, longer notes and delete.");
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
const moneySession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "money" } });
const money = (action, value) => call({ app: "money", token: moneySession.token, action: "everyday-" + action, value });
assert.equal(call({ app: "money", token: moneySession.token, action: "account" }).email, "space-owner@example.com");
assert.ok(money("list").items.some(item => item.id === bill.id));
assert.ok(money("list").items.every(item => ["bill", "goal", "spending", "payment", "contribution"].includes(item.type)));
assert.equal(money("list").tasks.length, 0);
const spend = { id: crypto.randomUUID(), type: "spending", title: "Groceries", day: today, amount: 4200, category: "Food" };
assert.equal(money("save", spend).item.category, "Food");
assert.ok(daily("list").items.some(item => item.id === spend.id));
assert.match(money("save", { ...maintenance, id: crypto.randomUUID() }).error, /unavailable/);
assert.match(money("complete", doneMaintenance).error, /Invalid Money action/);
assert.match(money("groceries", transfer).error, /Invalid Money action/);
assert.match(call({ app: "money", token: ownerLogin, action: "everyday-list" }).error, /Sign in/);
console.log("Passed: Money app sessions see and change only money records.");
const homeSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "home" } });
const home = (action, value) => call({ app: "home", token: homeSession.token, action: "everyday-" + action, value });
assert.equal(call({ app: "home", token: homeSession.token, action: "account" }).email, "space-owner@example.com");
assert.ok(home("list").items.some(item => item.id === maintenance.id));
assert.ok(home("list").items.every(item => ["meal", "maintenance", "errand", "completion"].includes(item.type)));
assert.deepEqual(home("list").preferences, {});
const errand = { id: crypto.randomUUID(), type: "errand", title: "Return library books", day: today, place: "Library", priority: "Normal" };
assert.equal(home("save", errand).item.place, "Library");
assert.ok(daily("list").items.some(item => item.id === errand.id));
assert.equal(home("complete", { id: errand.id, entryId: crypto.randomUUID(), occurrence: today }).item.done, true);
assert.ok(call({ app: "home", token: homeSession.token, action: "spaces-list" }).spaces.some(space => space.id === spaceId));
assert.equal(home("groceries", { ...transfer, entryId: crypto.randomUUID() }).space.id, spaceId);
assert.match(home("save", { ...spend, id: crypto.randomUUID() }).error, /unavailable/);
assert.match(home("pay", payment).error, /Invalid Home/);
assert.match(home("preferences", { showBillTitles: true }).error, /Invalid Home/);
assert.match(call({ app: "home", token: homeSession.token, action: "spaces-get", value: group }).error, /Invalid Home/);
assert.match(call({ app: "home", token: ownerLogin, action: "everyday-list" }).error, /Sign in/);
console.log("Passed: Home & Errands app sessions see and change only home records.");
const carSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "cars" } });
const cars = (action, value) => call({ app: "cars", token: carSession.token, action: action === "account" ? action : "cars-" + action, value });
const ownerSpending = () => call({ app: "login", token: ownerLogin, action: "everyday-list" }).items.filter(item => item.type === "spending");
assert.equal(cars("account").email, "space-owner@example.com");
const carDay = count => context.planningShift_(today, count);
const carId = crypto.randomUUID();
const civic = { id: carId, title: "Civic", year: 2019, plate: "ABC123", miles: 40000, notes: "" };
assert.equal(cars("save", civic).cars[0].miles, 40000);
assert.equal(cars("save", civic).cars.length, 1);
assert.match(cars("save", { ...civic, title: "Stale", revision: "old" }).error, /changed/);
assert.match(cars("save", { ...civic, id: crypto.randomUUID(), miles: -1 }).error, /mileage/);
const oil = { carId, id: crypto.randomUUID(), title: "Oil change", every: 5000, months: 6, day: carDay(100), at: 41000 };
const plates = { carId, id: crypto.randomUUID(), title: "Registration", every: 0, months: 12, day: "2027-01-31", at: 0, fixed: true };
assert.match(cars("reminder-save", { ...oil, day: "" }).error, /due next/);
assert.equal(cars("reminder-save", oil).cars[0].reminders[0].left, 1000);
cars("reminder-save", plates);
const fuel = { carId, id: crypto.randomUUID(), kind: "gas", day: carDay(-30), miles: 40300, gallons: 10125, cents: 3501, fill: "full", money: true };
assert.match(cars("log-save", { ...fuel, gallons: 0 }).error, /gallons/);
assert.match(cars("log-save", { ...fuel, day: carDay(5) }).error, /future/);
assert.equal(cars("log-save", fuel).cars[0].log.length, 1);
assert.equal(cars("log-save", fuel).cars[0].log.length, 1);
const gasSpending = ownerSpending().find(item => item.id === fuel.id);
assert.deepEqual([gasSpending.title, gasSpending.amount, gasSpending.category, gasSpending.day], ["Gas · Civic", 3501, "Gas", fuel.day]);
// Moving an entry to another month moves its record, and Money follows.
assert.equal(cars("log-save", { ...fuel, day: carDay(-70), cents: 3600 }).cars[0].log[0].day, carDay(-70));
assert.deepEqual([ownerSpending().find(item => item.id === fuel.id).amount, ownerSpending().find(item => item.id === fuel.id).day], [3600, carDay(-70)]);
assert.equal([...cloud.keys()].filter(key => key.includes("." + carId + ".")).length, 1);
assert.match(cars("save", { ...civic, miles: 100, revision: cars("list").cars[0].revision }).error, /Your log has 40,300/);
cars("log-save", { ...fuel, id: crypto.randomUUID(), miles: 40800, day: carDay(-1), money: false });
const nearly = cars("list").cars[0].reminders.find(item => item.id === oil.id);
assert.deepEqual([nearly.left, nearly.soon, nearly.overdue], [200, true, false]);
const dueCars = () => call({ app: "login", token: ownerLogin, action: "cars-due" }).items.map(item => item.title);
assert.ok(dueCars().includes("Oil change"));
assert.match(call({ app: "login", token: ownerLogin, action: "cars-list" }).error || "", /./);
const change = { carId, id: crypto.randomUUID(), kind: "service", title: "Oil change", day: today, miles: 40900, cents: 5999, done: [oil.id, plates.id], money: true };
const reminder = (result, id) => result.cars[0].reminders.find(item => item.id === id);
const changedOil = cars("log-save", change);
assert.deepEqual([reminder(changedOil, oil.id).at, reminder(changedOil, oil.id).day], [45900, context.carMonths_(today, 6)]);
assert.equal(reminder(changedOil, plates.id).day, "2028-01-31");
// Fixing the mileage moves the next oil change, but the registration must not skip another year.
const fixedOil = cars("log-save", { ...change, miles: 40950 });
assert.deepEqual([reminder(fixedOil, oil.id).at, reminder(fixedOil, plates.id).day], [45950, "2028-01-31"]);
assert.ok(!dueCars().includes("Oil change"));
assert.equal(context.carMonths_("2027-01-31", 1), "2027-02-28");
assert.ok(ownerSpending().some(item => item.id === change.id));
cars("log-delete", { carId, id: change.id });
assert.ok(!ownerSpending().some(item => item.id === change.id));
const once = { carId, id: crypto.randomUUID(), title: "Recall", every: 0, months: 0, day: today, at: 0 };
cars("reminder-save", once);
assert.equal(reminder(cars("log-save", { ...change, id: crypto.randomUUID(), done: [once.id], money: false }), once.id), undefined);
// Money and one person's cars reach their limits. Without Money, the log still saves.
records.set("filler", "x".repeat(400000));
assert.match(cars("log-save", { ...fuel, id: crypto.randomUUID() }).error, /Money is out of storage/);
assert.equal(cars("log-save", { ...fuel, id: crypto.randomUUID(), money: false }).error, undefined);
records.set("filler", "");
let fullCar;
for (let index = 0; index < 900 && !fullCar; index++) {
  fullCar = cars("log-save", { ...fuel, id: crypto.randomUUID(), day: carDay(-index), notes: "x".repeat(200), money: false }).error;
}
assert.match(fullCar, /Car care is full/);
records.delete("filler");
const carGuest = call({ app: "cars", token: signIn("cars-guest@example.com", "cars").token, action: "cars-list" });
assert.deepEqual(carGuest.cars, []);
assert.match(call({ app: "cars", token: signIn("cars-guest@example.com", "cars").token, action: "cars-log-save", value: fuel }).error, /unavailable/);
// Nothing is half saved while the storage service is down, and trying again doesn't repeat a cost.
storageDown = true;
const retried = { ...fuel, id: crypto.randomUUID() };
assert.match(cars("log-save", retried).error, /reached right now/);
assert.match(call({ app: "login", token: ownerLogin, action: "cars-due" }).error, /reached right now/);
storageDown = false;
assert.ok(!ownerSpending().some(item => item.id === retried.id));
const callsBefore = storageCalls.length;
assert.equal(call({ app: "login", token: ownerLogin, action: "cars-due" }).error, undefined);
assert.equal(storageCalls.length - callsBefore, 1);
const outsider = signIn("no-cars@example.com", "login").token;
records.set(context.platformUserKey_("no-cars@example.com"), JSON.stringify({ ...JSON.parse(records.get(context.platformUserKey_("no-cars@example.com"))), carsInvited: false }));
assert.match(call({ app: "login", token: outsider, action: "cars-due" }).error, /invite-only/);
assert.equal(storageCalls.length - callsBefore, 1);
assert.deepEqual(cars("delete", { id: carId }).cars, []);
cloud.set(context.carPrefix_("gone@example.com") + carId, "{}");
context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
assert.equal(cloud.has(context.carPrefix_("gone@example.com") + carId), false);
assert.ok(![...cloud.keys(), ...records.keys()].some(key => key.includes(carId)));
assert.ok(ownerSpending().some(item => item.id === fuel.id));
console.log("Passed: Car care reminders, log, Money link, limits and account isolation.");
// Checkout
{
  const lendSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "checkout" } });
  const lend = (action, value) => call({ app: "checkout", token: lendSession.token, action: action === "account" ? action : "checkout-" + action, value });
  const day = count => context.planningShift_(today, count);
  const dueLoans = token => call({ app: "login", token, action: "checkout-due" });
  assert.equal(lend("account").email, "space-owner@example.com");
  const drillId = crypto.randomUUID();
  const loan = { itemId: drillId, title: "Drill", id: crypto.randomUUID(), who: "Sam", contact: "sam@example.com", count: 1, day: day(-10), due: day(-1), notes: "" };
  const itemOf = (result, id) => result.items.find(item => item.id === id);
  // Lending something new adds it, and trying again after a lost answer changes nothing.
  const first = lend("loan-save", loan);
  assert.deepEqual([first.items.length, itemOf(first, drillId).loans.length, itemOf(first, drillId).count], [1, 1, 1]);
  assert.equal(itemOf(lend("loan-save", loan), drillId).revision, itemOf(first, drillId).revision);
  assert.match(lend("loan-save", { ...loan, who: "Alex" }).error, /another device/);
  const now = id => itemOf(lend("list"), id);
  const drill = () => ({ ...loan, revision: now(drillId).revision });
  assert.match(lend("loan-save", { ...drill(), id: crypto.randomUUID() }).error, /already lent out/);
  assert.match(lend("loan-save", { ...drill(), due: day(-20) }).error, /before the day/);
  assert.match(lend("loan-save", { ...drill(), day: day(3), due: "" }).error, /future/);
  assert.match(lend("loan-save", { ...drill(), returned: day(-11) }).error, /return date/);
  assert.match(lend("loan-save", { ...drill(), returned: day(2) }).error, /return date/);
  assert.match(lend("loan-save", { ...drill(), who: " " }).error, /./);
  assert.match(lend("loan-save", { ...drill(), count: 0 }).error, /how many/);
  assert.match(lend("other", { id: drillId }).error, /Invalid Checkout/);
  assert.match(lend("save", { id: "x", title: "Bad", count: 1 }).error, /valid item/);
  assert.deepEqual(dueLoans(ownerLogin).items.map(item => [item.title, item.who, item.day, item.overdue]), [["Drill", "Sam", day(-1), true]]);
  assert.match(call({ app: "login", token: ownerLogin, action: "checkout-list" }).error, /./);
  // Returned, and then undone.
  assert.equal(itemOf(lend("loan-save", { ...drill(), returned: today }), drillId).loans[0].returned, today);
  assert.deepEqual(dueLoans(ownerLogin).items, []);
  assert.equal(itemOf(lend("loan-save", { ...drill(), returned: "" }), drillId).loans[0].returned, undefined);
  // Several of the same thing can be with several people.
  const chairsId = crypto.randomUUID();
  const chairs = { id: chairsId, title: "Folding chair", count: 6, notes: "Garage" };
  const added = lend("save", chairs);
  assert.equal(itemOf(lend("save", chairs), chairsId).revision, itemOf(added, chairsId).revision);
  const seat = { itemId: chairsId, id: crypto.randomUUID(), who: "Alex", count: 4, day: today, due: day(4) };
  const lendChairs = changes => lend("loan-save", { ...seat, revision: now(chairsId).revision, ...changes });
  assert.equal(lendChairs({}).error, undefined);
  assert.match(lendChairs({ id: crypto.randomUUID(), count: 3 }).error, /Only 2 of these are/);
  assert.equal(lendChairs({ id: crypto.randomUUID(), who: "Kim", count: 2, due: day(5) }).error, undefined);
  assert.match(lend("save", { ...chairs, count: 5, revision: now(chairsId).revision }).error, /6 of these are lent out/);
  assert.deepEqual(dueLoans(ownerLogin).items.map(item => item.who).sort(), ["Alex", "Sam"]);
  assert.match(lend("delete", { id: chairsId, revision: "old" }).error, /another device/);
  // Old returned loans are forgotten, and open ones never are.
  for (let index = 0; index < 32; index++) lendChairs({ id: crypto.randomUUID(), who: "Past " + index, count: 1, day: day(-60 + index), due: "", returned: day(-50 + index) });
  const history = now(chairsId).loans;
  assert.deepEqual([history.filter(item => item.returned).length, history.filter(item => !item.returned).length], [30, 2]);
  assert.ok(!history.some(item => item.who === "Past 1") && history.some(item => item.who === "Past 31"));
  assert.equal(itemOf(lend("loan-delete", { itemId: chairsId, id: seat.id, revision: now(chairsId).revision }), chairsId).loans.length, 31);
  assert.equal(lend("loan-delete", { itemId: chairsId, id: seat.id, revision: "old" }).error, undefined);
  // Names from Home Inventory are only for people who can use it.
  records.set(context.inventoryPrefix_("space-owner@example.com") + "checkout-test", JSON.stringify({ title: "Ladder" }));
  assert.ok(lend("list").inventory.includes("Ladder"));
  records.delete(context.inventoryPrefix_("space-owner@example.com") + "checkout-test");
  const guestLogin = signIn("checkout-guest@example.com", "checkout").token;
  const guest = (action, value) => call({ app: "checkout", token: guestLogin, action: "checkout-" + action, value });
  assert.deepEqual(guest("list").items, []);
  assert.deepEqual(guest("delete", { id: drillId }).items, []);
  assert.ok(now(drillId));
  const guestKey = context.platformUserKey_("checkout-guest@example.com");
  records.set(guestKey, JSON.stringify({ ...JSON.parse(records.get(guestKey)), checkoutInvited: false }));
  assert.match(guest("list").error, /invite-only/);
  storageDown = true;
  assert.match(lend("loan-save", seat).error, /reached right now/);
  assert.match(dueLoans(ownerLogin).error, /reached right now/);
  storageDown = false;
  // The limits on things and on space.
  const prefix = context.checkoutPrefix_("space-owner@example.com");
  // Through the storage service, because storage/test.mjs repeats these calls on the real one.
  const store = context.cloudStore_();
  store.setProperties(Object.fromEntries(Array.from({ length: 298 }, (_, index) => [prefix + "filler" + index, JSON.stringify({ id: "f", title: "F", count: 1, loans: [] })])));
  assert.match(lend("save", { id: crypto.randomUUID(), title: "Too many", count: 1 }).error, /up to 300/);
  store.update({ removePrefix: [prefix + "filler"] });
  store.setProperty(prefix + "filler", JSON.stringify({ id: "f", title: "F", count: 1, notes: "x".repeat(199000), loans: [] }));
  assert.match(lend("save", { id: crypto.randomUUID(), title: "Big", count: 1, notes: "x".repeat(600) }).error, /Checkout is full/);
  store.deleteProperty(prefix + "filler");
  assert.ok(!itemOf(lend("delete", { id: drillId, revision: now(drillId).revision }), drillId));
  cloud.set(context.checkoutPrefix_("gone@example.com") + drillId, "{}");
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
  assert.ok(!cloud.has(context.checkoutPrefix_("gone@example.com") + drillId));
  assert.deepEqual(lend("delete", { id: chairsId, revision: now(chairsId).revision }).items, []);
  console.log("Passed: Checkout loans, returns, counts, limits, Today and account isolation.");
}
// Color palettes
{
  const open = (token, target) => call({ app: "login", token, action: "app-session", value: { target } }).token;
  const accountKey = context.platformUserKey_("space-owner@example.com"), account = records.get(accountKey);
  records.set(accountKey, JSON.stringify({ ...JSON.parse(account), ...Object.fromEntries(["palettes", "sites", "presentation", "document"].map(app => [app + "Invited", true])) }));
  const token = open(ownerLogin, "palettes");
  const mine = (action, value) => call({ app: "palettes", token, action: action === "account" ? action : "palettes-" + action, value });
  assert.equal(mine("account").email, "space-owner@example.com");
  assert.deepEqual(mine("list").palettes, []);
  const id = crypto.randomUUID(), sunset = { id, name: " Sunset ", colors: ["#112233", "#FFAA00", "#ffeecc"] };
  const [saved] = mine("save", sunset).palettes;
  assert.deepEqual([saved.name, saved.colors], ["Sunset", ["#112233", "#ffaa00", "#ffeecc"]]);
  // Trying again after a lost answer changes nothing, and an old copy can't overwrite a new one.
  assert.equal(mine("save", sunset).palettes[0].revision, saved.revision);
  assert.match(mine("save", { ...sunset, name: "Other" }).error, /another device/);
  const renamed = mine("save", { ...sunset, name: "Dusk", revision: saved.revision }).palettes;
  assert.deepEqual([renamed.length, renamed[0].name], [1, "Dusk"]);
  for (const [colors, message] of [[["#112233"], /2 to 10/], [Array.from({ length: 11 }, (_, index) => "#0000" + (10 + index)), /2 to 10/], ["red", /2 to 10/],
    [["#112233", "red"], /valid colors/], [["#112233", 5], /valid colors/], [["#112233", "#fff;}"], /valid colors/], [["#aabbcc", "#AABBCC"], /the same/]]) {
    assert.match(mine("save", { id: crypto.randomUUID(), name: "Bad", colors }).error, message);
  }
  assert.match(mine("save", { ...sunset, id: "x" }).error, /valid palette/);
  assert.match(mine("save", { ...sunset, id: crypto.randomUUID(), name: " " }).error, /./);
  assert.match(mine("other", { id }).error, /Invalid Color palettes/);
  // Sites and Presentation can read the list, and nothing else.
  for (const app of ["sites", "presentation"]) {
    const other = open(ownerLogin, app);
    assert.deepEqual(call({ app, token: other, action: "palettes-list" }).palettes, renamed);
    assert.match(call({ app, token: other, action: "palettes-delete", value: { id, revision: renamed[0].revision } }).error, /Invalid/);
  }
  assert.match(call({ app: "document", token: open(ownerLogin, "document"), action: "palettes-list" }).error, /Invalid Document/);
  // Other people have their own, and Sites alone doesn't open Color palettes.
  const joined = (email, app) => {
    records.set(context.platformUserKey_(email), JSON.stringify({ email, [app + "Invited"]: true }));
    return signIn(email, app).token;
  };
  const guest = joined("palettes-guest@example.com", "palettes");
  assert.deepEqual(call({ app: "palettes", token: guest, action: "palettes-list" }).palettes, []);
  assert.deepEqual(call({ app: "palettes", token: guest, action: "palettes-delete", value: { id } }).palettes, []);
  const siteGuest = joined("palettes-sites@example.com", "sites");
  assert.match(call({ app: "sites", token: siteGuest, action: "palettes-list" }).error, /invite-only/);
  const prefix = context.palettesPrefix_("space-owner@example.com"), store = context.cloudStore_();
  store.setProperties(Object.fromEntries(Array.from({ length: 199 }, (_, index) => [prefix + "filler" + index, JSON.stringify({ id: "f", name: "F", colors: [], changed: 0 })])));
  assert.match(mine("save", { ...sunset, id: crypto.randomUUID() }).error, /up to 200/);
  store.update({ removePrefix: [prefix + "filler"] });
  assert.match(mine("delete", { id, revision: "old" }).error, /another device/);
  storageDown = true;
  assert.match(mine("list").error, /reached right now/);
  storageDown = false;
  assert.deepEqual(mine("delete", { id, revision: renamed[0].revision }).palettes, []);
  cloud.set(context.palettesPrefix_("gone@example.com") + id, "{}");
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
  assert.ok(!cloud.has(context.palettesPrefix_("gone@example.com") + id));
  records.set(accountKey, account);
  console.log("Passed: Color palettes, limits, Sites and Presentation access, and account isolation.");
}

// Resume builder
{
  const resumeSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "resume" } });
  const cv = (action, value) => call({ app: "resume", token: resumeSession.token, action: action === "account" ? action : "resume-" + action, value });
  assert.equal(cv("account").email, "space-owner@example.com");
  assert.deepEqual(cv("get"), { details: null, resumes: [] });
  const jobId = crypto.randomUUID();
  const details = { contact: { name: " Sam Lee ", email: "sam@example.com" }, summary: "Hello", skills: "One, two",
    experience: [{ id: jobId, title: "Cook", org: "Café", start: "2024", end: "Present", notes: "First\nSecond", extra: "dropped" }] };
  const first = cv("details-save", details);
  assert.ok(first.revision);
  // Trying again after a lost answer changes nothing, and an older copy can't replace a newer one.
  assert.equal(cv("details-save", details).revision, first.revision);
  assert.match(cv("details-save", { ...details, summary: "Other" }).error, /another device/);
  const stored = cv("get").details;
  assert.deepEqual([stored.contact.name, stored.experience[0].notes, stored.experience[0].extra, stored.education], ["Sam Lee", "First\nSecond", undefined, []]);
  const second = cv("details-save", { ...stored, summary: "Newer" });
  assert.notEqual(second.revision, first.revision);
  const entry = changes => ({ ...details, revision: second.revision, experience: [{ id: jobId, ...changes }] });
  assert.match(cv("details-save", entry({ title: "x".repeat(121) })).error, /too long/);
  assert.match(cv("details-save", entry({ id: "bad" })).error, /isn't valid/);
  assert.match(cv("details-save", { ...entry({}), education: [{ id: jobId }] }).error, /isn't valid/);
  assert.match(cv("details-save", { ...entry({}), projects: Array.from({ length: 41 }, () => ({ id: crypto.randomUUID() })) }).error, /up to 40/);
  assert.match(cv("details-save", { ...entry({}), projects: Array.from({ length: 19 }, () => ({ id: crypto.randomUUID(), notes: "x".repeat(3000) })) }).error, /too long to save/);
  assert.equal(cv("get").details.summary, "Newer");
  const resume = { id: crypto.randomUUID(), name: "Jobs", design: "modern", color: "green", size: "medium", paper: "letter", fit: true, headline: "", summary: "",
    order: ["skills", "experience"], hidden: ["summary", jobId] };
  const made = cv("save", resume);
  assert.equal(cv("save", resume).revision, made.revision);
  assert.match(cv("save", { ...resume, color: "teal" }).error, /another device/);
  for (const [bad, message] of [[{ design: "other" }, /design/], [{ color: "constructor" }, /design/], [{ order: ["skills", "skills"] }, /isn't valid/], [{ order: ["other"] }, /isn't valid/],
    [{ hidden: ["other"] }, /isn't valid/], [{ name: " " }, /required/]]) assert.match(cv("save", { ...resume, revision: made.revision, ...bad }).error, message);
  assert.match(cv("save", { ...resume, id: "details" }).error, /valid resume/);
  const listed = cv("get").resumes;
  assert.deepEqual([listed.length, listed[0].fit, listed[0].hidden, listed[0].revision], [1, true, ["summary", jobId], made.revision]);
  assert.match(cv("other", { id: resume.id }).error, /Invalid Resume/);
  // Each account only reaches its own.
  const guestLogin = signIn("resume-guest@example.com", "resume").token;
  const guest = (action, value) => call({ app: "resume", token: guestLogin, action: "resume-" + action, value });
  assert.deepEqual(guest("get"), { details: null, resumes: [] });
  assert.deepEqual(guest("delete", { id: resume.id, revision: made.revision }), {});
  assert.equal(cv("get").resumes.length, 1);
  const guestKey = context.platformUserKey_("resume-guest@example.com");
  records.set(guestKey, JSON.stringify({ ...JSON.parse(records.get(guestKey)), resumeInvited: false }));
  assert.match(guest("get").error, /invite-only/);
  storageDown = true;
  assert.match(cv("get").error, /reached right now/);
  storageDown = false;
  const prefix = context.resumePrefix_("space-owner@example.com");
  // Through the storage service, because storage/test.mjs repeats these calls on the real one.
  const store = context.cloudStore_();
  store.setProperties(Object.fromEntries(Array.from({ length: 29 }, (_, index) => [prefix + "r.filler" + index, JSON.stringify({ id: "f", created: index })])));
  assert.match(cv("save", { ...resume, id: crypto.randomUUID() }).error, /up to 30/);
  store.update({ removePrefix: [prefix + "r.filler"] });
  assert.match(cv("delete", { id: resume.id, revision: "old" }).error, /another device/);
  assert.deepEqual(cv("delete", { id: resume.id, revision: made.revision }), {});
  assert.deepEqual(cv("delete", { id: resume.id, revision: made.revision }), {});
  assert.deepEqual(cv("get").resumes, []);
  cloud.set(context.resumePrefix_("gone@example.com") + "details", "{}");
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
  assert.ok(!cloud.has(context.resumePrefix_("gone@example.com") + "details"));
  store.deleteProperty(prefix + "details");
  console.log("Passed: Resume builder details, resumes, limits and account isolation.");
}
// Letters to file
{
  const owner = "space-owner@example.com";
  const open = target => call({ app: "login", token: ownerLogin, action: "app-session", value: { target } }).token;
  const ownerKey = context.platformUserKey_(owner);
  records.set(ownerKey, JSON.stringify({ ...JSON.parse(records.get(ownerKey)), emailInvited: true }));
  const session = open("letters"), emailSession = open("email");
  const file = (action, value) => call({ app: "letters", token: session, action: action === "account" ? action : "letters-" + action, value });
  const mail = (action, value) => call({ app: "email", token: emailSession, action: "letters-" + action, value });
  const day = count => context.planningShift_(today, count);
  const due = token => call({ app: "login", token, action: "letters-due" });
  const now = id => file("list").items.find(item => item.id === id);
  assert.equal(file("account").email, owner);
  const id = crypto.randomUUID();
  const lease = { id, title: "Lease", topic: "Home", from: "Landlord", day: day(-30), notes: "Two years",
    files: [{ id: "drive_file-1", name: "Lease.pdf", type: "application/pdf" }], remind: { day: day(-1), note: "Renew", repeat: "monthly" } };
  const first = file("save", lease);
  assert.equal(first.items.length, 1);
  // Trying again after a lost answer changes nothing.
  assert.equal(file("save", lease).items[0].revision, first.items[0].revision);
  assert.match(file("save", { ...lease, title: "Other" }).error, /another device/);
  assert.deepEqual(due(ownerLogin).items, [{ id, title: "Lease", note: "Renew", day: day(-1) }]);
  assert.match(call({ app: "login", token: ownerLogin, action: "letters-list" }).error, /./);
  const fresh = changes => ({ ...now(id), ...changes });
  for (const [bad, message] of [[{ title: " " }, /required/], [{ topic: "" }, /required/], [{ day: "2026-02-30" }, /valid date/], [{ remind: { day: "soon" } }, /valid date/],
    [{ remind: { day: today, repeat: "hourly" } }, /how often/], [{ files: [{ id: "../x", name: "x", type: "a/b" }] }, /couldn’t be added/],
    [{ files: Array(11).fill(lease.files[0]) }, /up to 10 files/], [{ files: "x" }, /up to 10 files/]]) assert.match(file("save", fresh(bad)).error, message);
  assert.match(file("save", { ...lease, id: "x" }).error, /valid letter/);
  assert.match(file("other", { id }).error, /Invalid Letters/);
  // A repeating reminder moves past today, and a single one goes away.
  file("done", { id, revision: now(id).revision });
  assert.ok(now(id).remind.day > today);
  assert.deepEqual(due(ownerLogin).items.length, now(id).remind.day <= day(4) ? 1 : 0);
  assert.match(file("done", { id, revision: "old" }).error, /another device/);
  file("save", fresh({ remind: { day: "2024-01-31", repeat: "yearly" } }));
  file("done", { id, revision: now(id).revision });
  assert.match(now(id).remind.day, /-01-31$/);
  file("save", fresh({ remind: { day: "2026-01-31", repeat: "monthly" } }));
  file("done", { id, revision: now(id).revision });
  assert.equal(now(id).remind.anchor, 31);
  file("save", fresh({ notes: "Changed" }));
  assert.equal(now(id).remind.anchor, 31);
  file("save", fresh({ remind: { day: day(4) } }));
  file("done", { id, revision: now(id).revision });
  assert.equal(now(id).remind, undefined);
  // Emails arrive from Email, with their words kept apart from the list.
  const letter = crypto.randomUUID(), words = "Your policy \"A\" renews.\n" + "é".repeat(30000);
  const email = { id: letter, title: "Policy", topic: "home", from: "Insurer", day: today, files: [], mail: "18c2f0aa11bb22cc", text: words, cut: true };
  assert.deepEqual(mail("save", email), { saved: true });
  assert.deepEqual(mail("save", email), { saved: true });
  assert.deepEqual(mail("topics", { mail: email.mail }), { topics: ["Home"], filed: { id: letter, topic: "Home" } });
  assert.equal(mail("topics", {}).filed, undefined);
  assert.match(mail("save", { ...email, id: crypto.randomUUID() }).error, /already filed/);
  assert.match(mail("save", { ...email, id: crypto.randomUUID(), mail: "a b" }).error, /valid email/);
  assert.match(mail("list").error, /./);
  assert.match(mail("delete", { id: letter, revision: now(letter).revision }).error, /./);
  assert.ok(!JSON.stringify(file("list")).includes("policy"));
  assert.equal(file("text", { id: letter }).text, words.trim());
  assert.deepEqual(file("search", { query: "RENEWS" }).ids, [letter]);
  assert.deepEqual(file("search", { query: "zebra" }).ids, []);
  // Editing keeps what came from the email.
  file("save", { ...now(letter), title: "Car policy", topic: "Insurance", mail: "ffffffffffffffff", text: "x" });
  assert.deepEqual([now(letter).mail, now(letter).cut, file("text", { id: letter }).text.length], [email.mail, true, words.length]);
  // Renaming a topic moves its letters, and can join another topic.
  assert.deepEqual(file("topic", { from: "Home", to: "house" }).items.map(item => item.topic).sort(), ["Insurance", "house"]);
  assert.deepEqual(file("topic", { from: "house", to: "House" }).items.map(item => item.topic).sort(), ["House", "Insurance"]);
  assert.deepEqual(file("topic", { from: "House", to: "insurance" }).items.map(item => item.topic), ["Insurance", "Insurance"]);
  // Other people see nothing, and need an invitation.
  const guestLogin = signIn("letters-guest@example.com", "letters").token;
  const guest = (action, value) => call({ app: "letters", token: guestLogin, action: "letters-" + action, value });
  assert.deepEqual(guest("list").items, []);
  assert.equal(guest("text", { id: letter }).text, "");
  assert.deepEqual(guest("search", { query: "renews" }).ids, []);
  assert.deepEqual(guest("delete", { id: letter }).items, []);
  assert.ok(now(letter));
  const guestKey = context.platformUserKey_("letters-guest@example.com");
  records.set(guestKey, JSON.stringify({ ...JSON.parse(records.get(guestKey)), lettersInvited: false, emailInvited: true }));
  assert.match(guest("list").error, /invite-only/);
  const guestEmail = signIn("letters-guest@example.com", "email").token;
  records.set(guestKey, JSON.stringify({ ...JSON.parse(records.get(guestKey)), lettersInvited: false }));
  assert.match(call({ app: "email", token: guestEmail, action: "letters-topics" }).error, /invite-only/);
  storageDown = true;
  assert.match(file("list").error, /reached right now/);
  storageDown = false;
  // The limits on letters and on space.
  const store = context.cloudStore_(), prefix = context.letterPrefix_(owner);
  const filler = (index, extra) => [prefix + "filler" + index, JSON.stringify({ id: "filler" + index, title: "F", topic: "F", from: "", day: today, notes: "", files: [], ...extra })];
  store.setProperties(Object.fromEntries(Array.from({ length: 498 }, (_, index) => filler(index))));
  assert.match(file("save", { ...lease, id: crypto.randomUUID() }).error, /up to 500/);
  store.update({ removePrefix: [prefix + "filler"] });
  store.setProperties(Object.fromEntries([filler(0, { notes: "x".repeat(400000) })]));
  assert.match(file("save", { ...lease, id: crypto.randomUUID() }).error, /is full/);
  store.setProperties(Object.fromEntries([filler(0, { words: 1990000 })]));
  assert.match(mail("save", { ...email, id: crypto.randomUUID(), mail: "18c2f0aa11bb22cd" }).error, /no room for more emails/);
  store.update({ removePrefix: [prefix + "filler"] });
  // Deleting a letter, or an account, takes the email's words too.
  assert.match(file("delete", { id: letter, revision: "old" }).error, /another device/);
  file("delete", { id: letter, revision: now(letter).revision });
  assert.ok(![...cloud.keys()].some(key => key.includes(letter)));
  mail("save", email);
  assert.ok(cloud.has(context.letterTextPrefix_(owner) + letter));
  for (const name of ["letterPrefix_", "letterTextPrefix_"]) cloud.set(context[name]("gone@example.com") + id, "{}");
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
  assert.ok(![context.letterPrefix_, context.letterTextPrefix_].some(name => cloud.has(name("gone@example.com") + id)));
  for (const item of file("list").items) file("delete", { id: item.id, revision: item.revision });
  assert.deepEqual(file("list").items, []);
  records.set(ownerKey, JSON.stringify({ ...JSON.parse(records.get(ownerKey)), emailInvited: false }));
  console.log("Passed: Letters to file topics, reminders, filed emails, search, limits, Today and account isolation.");
}
const cookSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "recipes" } });
const cook = (action, value) => call({ app: "recipes", token: cookSession.token, action, value });
assert.equal(cook("account").email, "space-owner@example.com");
const recipe = { id: crypto.randomUUID(), title: "Tomato soup", servings: 4, minutes: 35, tags: ["Soup", "Soup"],
  ingredients: ["2 cups stock", "6 tomatoes"], steps: "Simmer.", source: "https://example.com/soup", favorite: true };
const savedRecipe = cook("recipes-save", recipe).recipe;
assert.deepEqual(savedRecipe.tags, ["Soup"]);
assert.match(cook("recipes-save", recipe).error, /changed/);
assert.match(cook("recipes-save", { ...savedRecipe, source: "javascript:alert(1)" }).error, /web address/);
assert.match(cook("recipes-save", { ...savedRecipe, ingredients: Array(41).fill("Salt") }).error, /40/);
assert.match(cook("recipes-save", { ...savedRecipe, steps: "x".repeat(4001) }).error, /4000/);
assert.equal(cook("recipes-save", { ...savedRecipe, steps: "x".repeat(4000) }).recipe.steps.length, 4000);
const soupMeal = { id: crypto.randomUUID(), type: "meal", title: "Tomato soup", day: today, ingredients: ["2 cups stock"], slot: "lunch", recipeId: recipe.id, servings: 2 };
assert.equal(cook("everyday-save", soupMeal).item.slot, "lunch");
assert.ok(cook("recipes-list").meals.every(item => item.type === "meal"));
// An edit in Home & Errands doesn't know about the slot or the recipe, and keeps both.
const plannedSoup = home("list").items.find(item => item.id === soupMeal.id);
const editedSoup = home("save", { id: plannedSoup.id, type: "meal", title: "Soup night", day: today, ingredients: ["Stock"], revision: plannedSoup.revision }).item;
assert.deepEqual([editedSoup.title, editedSoup.slot, editedSoup.recipeId, editedSoup.servings], ["Soup night", "lunch", recipe.id, 2]);
assert.deepEqual(cook("everyday-save", { ...soupMeal, id: crypto.randomUUID(), ingredients: [] }).item.ingredients, []);
assert.match(cook("everyday-save", { ...soupMeal, id: crypto.randomUUID(), slot: "brunch" }).error, /meal of the day/);
assert.match(cook("everyday-save", { ...errand, id: crypto.randomUUID() }).error, /unavailable/);
assert.match(cook("everyday-delete", { id: errand.id }).error, /unavailable/);
assert.match(cook("everyday-list").error, /Invalid Recipes/);
assert.equal(cook("everyday-groceries", { id: soupMeal.id, entryId: crypto.randomUUID(), spaceId, ingredients: ["Stock"] }).space.id, spaceId);
const shop = { items: [{ id: crypto.randomUUID(), title: "2 eggs" }, { id: crypto.randomUUID(), title: "Milk" }] };
assert.equal(cook("shopping-add", shop).shopping.length, 2);
assert.equal(cook("shopping-add", shop).shopping.length, 2);
const homeShopping = (action, value) => call({ app: "home", token: homeSession.token, action: "shopping-" + action, value });
assert.equal(homeShopping("check", { ids: [shop.items[0].id], done: true }).shopping[0].done, true);
assert.deepEqual(cook("shopping-remove", { ids: [shop.items[0].id] }).shopping.map(item => item.title), ["Milk"]);
assert.equal(cook("shopping-add", { items: Array.from({ length: 100 }, () => ({ id: crypto.randomUUID(), title: "Salt" })) }).shopping.length, 101);
assert.match(cook("shopping-add", { items: Array.from({ length: 100 }, () => ({ id: crypto.randomUUID(), title: "Salt" })) }).error, /200 items/);
cook("shopping-remove", { ids: cook("shopping-list").shopping.slice(1).map(item => item.id) });
assert.deepEqual(cook("everyday-delete", { id: soupMeal.id }), {});
assert.ok(!home("list").items.some(item => item.id === soupMeal.id));
// Recipes and the list are only in the storage service, and the meal plan opens without it.
assert.ok(![...records.keys()].some(key => /^(recipes|shopping)\./.test(key)));
storageDown = true;
const cookOffline = cook("recipes-list");
assert.match(cookOffline.unavailable, /can’t be reached/);
assert.deepEqual([cookOffline.recipes, cookOffline.shopping], [[], null]);
assert.ok(cookOffline.meals.length);
assert.match(cook("recipes-save", { ...recipe, id: crypto.randomUUID() }).error, /can’t be reached/);
assert.ok(home("list").items.length);
storageDown = false;
assert.equal(cook("recipes-list").recipes.length, 1);
context.cloudStore_().setProperties({ [context.recipePrefix_("gone@example.com") + "a"]: "{}", [context.shoppingKey_("gone@example.com")]: "[]" });
const storedBefore = cloud.size;
context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), "Gone@example.com");
assert.equal(cloud.size, storedBefore - 2);
const ownRecipes = context.recipePrefix_("space-owner@example.com");
const manyRecipes = Object.fromEntries(Array.from({ length: 299 }, (_, index) => [ownRecipes + index, "{}"]));
context.cloudStore_().setProperties(manyRecipes);
assert.match(cook("recipes-save", { ...recipe, id: crypto.randomUUID() }).error, /300 recipes/);
context.cloudStore_().update({ remove: Object.keys(manyRecipes) });
cook("shopping-add", { items: [{ id: crypto.randomUUID(), title: "Bread" }] });
cook("shopping-check", { ids: cook("shopping-list").shopping.slice(0, 1).map(item => item.id), done: true });
assert.deepEqual(homeShopping("clear", {}).shopping.map(item => item.title), ["Bread"]);
const otherCook = call({ app: "recipes", token: call({ app: "login", token: memberLogin, action: "app-session", value: { target: "recipes" } }).token, action: "recipes-list" });
assert.deepEqual([otherCook.recipes, otherCook.meals, otherCook.shopping], [[], [], []]);
assert.match(call({ app: "recipes", token: ownerLogin, action: "recipes-list" }).error, /Sign in/);
context.cloudStore_().update({ removePrefix: [ownRecipes, context.shoppingKey_("space-owner@example.com")] });
assert.equal(cloud.size, 0);
console.log("Passed: Recipes & Meals recipes, meals shared with Home & Errands, shopping list and storage limits.");
console.log("Passed: Phase 4 bill rollover, private money and preferences, savings, shared ingredients, and maintenance history.");

// School: private classes, work and grades, and tasks moved out of Checklist.
assert.match(call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "school" } }).error, /invite-only/);
for (const email of ["space-owner@example.com", "school-other@example.com"]) {
  if (!records.has(context.platformUserKey_(email))) inviteFixture(email);
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({ ...JSON.parse(records.get(key)), schoolInvited: true }));
}
const schoolSession = call({ app: "login", token: ownerLogin, action: "app-session", value: { target: "school" } }).token;
const schoolOther = signIn("school-other@example.com", "school", false).token;
const school = (action, value, token = schoolSession) => call({ app: "school", token, action: "school-" + action, value });
const biology = { classId: crypto.randomUUID(), name: "Biology", teacher: "Dr. Lee", color: "green", days: [3, 1], start: "09:00", end: "09:50", weights: { homework: 30, test: 70 } };
const savedClass = school("class-save", biology).classes[0];
assert.deepEqual(savedClass.days, [1, 3]);
assert.equal(school("class-save", biology).classes[0].revision, savedClass.revision);
assert.match(school("class-save", { ...biology, revision: "old" }).error, /changed/);
for (const bad of [{ color: "url(x)" }, { days: [7] }, { end: "08:00" }, { weights: { test: 101 } }, { name: "" }]) {
  assert.ok(school("class-save", { ...biology, classId: crypto.randomUUID(), ...bad }).error, JSON.stringify(bad));
}
const homework = { id: "aaaaaaaaaa", kind: "homework", title: "Lab report", due: today, done: false, score: null, points: 20, notes: "Bring gloves" };
const work = (list, extra) => school("work-save", { classId: biology.classId, work: list, ...extra });
assert.deepEqual(work([homework]).classes[0].work, [homework]);
assert.equal(work([homework]).classes[0].work.length, 1);
for (const bad of [{ id: "A" }, { kind: "x" }, { due: "2027-02-30" }, { score: 5, points: null }, { score: -1 }, { title: "" }]) {
  assert.ok(work([{ ...homework, id: "bbbbbbbbbb", ...bad }]).error, JSON.stringify(bad));
}
assert.deepEqual(school("list", undefined, schoolOther).classes, []);
assert.match(school("work-done", { classId: biology.classId, id: homework.id, done: true }, schoolOther).error, /unavailable/);
const schoolHub = (action, value) => call({ app: "login", token: ownerLogin, action, value });
assert.deepEqual(schoolHub("school-due", { to: today }).work.map(item => item.title), ["Lab report"]);
assert.deepEqual(schoolHub("calendar-list", { from: today, to: today }).school.map(item => item.className), ["Biology"]);
assert.equal(schoolHub("spaces-search", { query: "gloves" }).items[0].classId, biology.classId);
assert.equal(schoolHub("school-work-done", { classId: biology.classId, id: homework.id, done: true }).classes[0].work[0].done, true);
assert.deepEqual(schoolHub("school-due", { to: today }).work, []);
assert.ok(schoolHub("school-class-delete", { classId: biology.classId, revision: savedClass.revision }).error);
const history = { ...biology, classId: crypto.randomUUID(), name: "History", weights: {} };
school("class-save", history);
const movedWork = school("work-save", { classId: history.classId, fromClass: biology.classId, work: [homework] }).classes;
assert.deepEqual(movedWork.map(item => item.work.length), [1, 0]);
const readTask = { id: crypto.randomUUID(), title: "Read chapter 4", due: today };
const keepTask = { id: crypto.randomUUID(), title: "Buy milk" };
for (const task of [readTask, keepTask]) assert.equal(schoolHub("add", task).error, undefined);
assert.ok(school("tasks").tasks.some(task => task.id === readTask.id && task.due === today));
const imported = school("import", { classId: history.classId, kind: "reading", tasks: [readTask.id] }).classes[0].work;
assert.deepEqual(imported.map(item => [item.kind, item.title, item.due]).at(-1), ["reading", "Read chapter 4", today]);
const left = schoolHub("list").tasks.map(task => task.id);
assert.ok(left.includes(keepTask.id) && !left.includes(readTask.id));
assert.match(school("import", { classId: history.classId, kind: "reading", tasks: [readTask.id] }).error, /no longer/);
assert.equal(school("work-delete", { classId: history.classId, id: homework.id }).classes[0].work.length, 1);
const code = number => String(number).padStart(10, "0");
const reading = (start, title = "Chapter") => Array.from({ length: 60 }, (item, index) => ({ id: code(start + index), kind: "reading", title: title + " " + index, due: today }));
let filled;
const big = crypto.randomUUID();
school("class-save", { ...history, classId: big, name: "Big" });
for (filled = 0; !filled || filled < 60; filled += 1) {
  const reply = school("work-save", { classId: big, work: reading(filled * 60, "x".repeat(150)) });
  if (reply.error) { assert.match(reply.error, /class is full/); break; }
}
assert.ok(filled > 4 && filled < 10);
assert.equal(school("list").classes.find(item => item.id === big).work.length, filled * 60);
const bigKey = context.schoolPrefix_("space-owner@example.com") + big;
const copies = Array.from({ length: 6 }, () => crypto.randomUUID());
context.cloudStore_().setProperties(Object.fromEntries(copies.map(id => [bigKey.replace(big, id), JSON.stringify({ ...JSON.parse(cloud.get(bigKey)), id })])));
assert.match(school("class-save", { ...history, classId: crypto.randomUUID() }).error, /School is full/);
for (const id of [big, ...copies]) assert.equal(school("class-delete", { classId: id, revision: school("list").classes.find(item => item.id === id).revision }).deleted, id);
// School's records are only in the storage service, under keys it accepts even with Google's = padding.
assert.ok(![...records.keys()].some(key => key.startsWith("school.")));
assert.ok([...cloud.keys()].every(key => /^[\w.@-]{1,300}$/.test(key)));
// Other apps keep working when the storage service is down, and use their copy while they have one.
const forget = () => context.schoolForget_("space-owner@example.com");
assert.equal(schoolHub("calendar-list", { from: today, to: today }).school.length, 1);
storageDown = true;
assert.equal(schoolHub("calendar-list", { from: today, to: today }).school.length, 1);
forget();
assert.equal(schoolHub("calendar-list", { from: today, to: today }).school, null);
assert.equal(context.schoolClasses_(null, "space-owner@example.com").length, 0);
assert.ok(schoolHub("spaces-search", { query: "Buy milk" }).items.length);
assert.match(schoolHub("school-due", { to: today }).error, /can’t be reached/);
const retryTask = { id: crypto.randomUUID(), title: "Read chapter 5", due: today };
schoolHub("add", retryTask);
assert.match(school("import", { classId: history.classId, kind: "reading", tasks: [retryTask.id] }).error, /can’t be reached/);
assert.ok(schoolHub("list").tasks.some(task => task.id === retryTask.id));
storageDown = false;
// Moving the same task again after an interruption doesn't add it twice.
const checklistKey = context.checklistKey_("space-owner@example.com"), checklistBefore = records.get(checklistKey);
for (let count = 0; count < 2; count++) {
  records.set(checklistKey, checklistBefore);
  assert.equal(school("import", { classId: history.classId, kind: "reading", tasks: [retryTask.id] }).classes[0].work.length, 2);
}
// Finished classes stay in School but leave every other app.
const historyNow = school("list").classes.find(item => item.id === history.classId);
assert.deepEqual(school("class-save", { ...history, revision: historyNow.revision, archived: true }).error, undefined);
assert.ok(!schoolHub("school-due", { to: today }).work.some(item => item.classId === history.classId));
assert.ok(!context.schoolClasses_(null, "space-owner@example.com").some(item => item.id === history.classId));
assert.ok(context.schoolClasses_(null, "space-owner@example.com").some(item => item.title === "Biology"));
// The calculator's saved formulas: private, limited, and apart from the classes.
{
  const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  const formula = { id: crypto.randomUUID(), name: "Area of a circle", text: "A = π r^2", note: "r = radius" };
  same(school("formulas").formulas, []);
  same(school("formula-save", formula).formulas, [{ ...formula, classId: "" }]);
  same(school("formula-save", { ...formula, name: "Circle", classId: biology.classId }).formulas.map(item => item.name), ["Circle"]);
  assert.ok(school("list").classes.every(item => item.name && item.work));
  same(school("formulas", undefined, schoolOther).formulas, []);
  assert.ok(schoolHub("school-formulas").error);
  for (const bad of [{ id: "x" }, { name: "" }, { text: "" }, { text: "x".repeat(201) }, { note: "x".repeat(201) }, { classId: "x" }]) {
    assert.ok(school("formula-save", { ...formula, ...bad }).error, JSON.stringify(bad));
  }
  for (let count = 1; count < 100; count += 1) assert.equal(school("formula-save", { ...formula, id: crypto.randomUUID() }).error, undefined);
  assert.match(school("formula-save", { ...formula, id: crypto.randomUUID() }).error, /up to 100/);
  assert.equal(school("formula-save", formula).formulas.length, 100);
  assert.equal(school("formula-delete", { id: formula.id }).formulas.length, 99);
  school("formula-save", formula, schoolOther);
  for (const item of school("formulas").formulas) school("formula-delete", { id: item.id });
  // The other person's formula goes with the rest of their account, below.
  same([...cloud.keys()].filter(key => key.startsWith("schoolcalc.")), [context.schoolFormulasKey_("school-other@example.com")]);
}
school("class-save", { ...biology, classId: crypto.randomUUID() }, schoolOther);
assert.ok([...cloud.keys()].some(key => key.startsWith("school.") && !key.startsWith(context.schoolPrefix_("space-owner@example.com"))));
assert.equal(school("list").classes.length, 2);
context.platformDeletePrivateData_(properties(records), "school-other@example.com");
assert.deepEqual([...cloud.keys()].filter(key => !key.startsWith(context.schoolPrefix_("space-owner@example.com"))), []);
for (const item of school("list").classes) assert.equal(school("class-delete", { classId: item.id, revision: item.revision }).deleted, item.id);
assert.match(school("everyday-list").error, /Unknown School|Choose a class|Invalid School/);
assert.match(call({ app: "school", token: schoolSession, action: "everyday-list" }).error, /Invalid School/);
vm.runInThisContext(fs.readFileSync("school-pages/school-logic.js", "utf8"));
const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
same(cmSchool.parse("Jan 12  Chapter 1\n1/19 - Chapters 2–3\nChapter 4 (pp. 3–9), due Friday, January 22nd\n2027-02-01: Essay\n\nFeb 30 Oops\nNo date\n• Mon 12/28 Review", "2026-12-25"), [
  { title: "Chapter 1", due: "2027-01-12" }, { title: "Chapters 2–3", due: "2027-01-19" }, { title: "Chapter 4 (pp. 3–9)", due: "2027-01-22" },
  { title: "Essay", due: "2027-02-01" }, { title: "Feb 30 Oops", due: "" }, { title: "No date", due: "" }, { title: "Review", due: "2026-12-28" }]);
same(cmSchool.parse("January 5\nChapter 1\nChapter 2\nJan 7\nChapter 3", "2027-01-20").map(item => item.due), ["2027-01-05", "2027-01-05", "2027-01-07"]);
same(cmSchool.parse("Dec 20 Late work\nMarch 3 Next", "2027-01-05").map(item => item.due), ["2026-12-20", "2027-03-03"]);
same(cmSchool.spread({ label: "Chapter", from: 1, to: 5, size: 2, start: "2027-01-05", days: [1, 3] }),
  [{ title: "Chapters 1–2", due: "2027-01-06" }, { title: "Chapters 3–4", due: "2027-01-11" }, { title: "Chapter 5", due: "2027-01-13" }]);
const graded = [{ kind: "homework", score: 9, points: 10 }, { kind: "homework", score: 8, points: 10 }, { kind: "test", score: 35, points: 50 }, { kind: "test", score: null, points: 50 }];
assert.equal(Math.round(cmSchool.grade({ work: graded, weights: {} }).percent * 100), 7429);
assert.equal(Math.round(cmSchool.grade({ work: graded, weights: { homework: 50, test: 50 } }).percent * 100), 7750);
assert.equal(cmSchool.grade({ work: [], weights: {} }).percent, null);
assert.equal(cmSchool.letter(92.96), "A");
assert.equal(cmSchool.letter(59.9), "F");
// The calculator reads what is typed with its own parser.
vm.runInThisContext(fs.readFileSync("school-pages/school-math.js", "utf8"));
{
  const { read, work, solve, format, fraction, convert, units, common } = cmMath;
  const is = (text, answer, values, degrees) => assert.equal(format(work(text, values, degrees)), answer, text);
  for (const [text, answer] of [["0.1 + 0.2", "0.3"], ["2(3 + 4)^2", "98"], ["-3^2", "−9"], ["2^-3", "0.125"], ["2^3^2", "512"], ["6/2(1+2)", "9"], ["|2-5||3|", "9"],
    ["sin^2(30) + cos^2(30)", "1"], ["sin^-1(0.5)", "30"], ["tan 45", "1"], ["5!", "120"], ["1,234.5*2", "2,469"], ["max(1,200)", "200"], ["√(3²+4²)", "5"],
    ["(-8)^(1/3)", "−2"], ["log(1000)", "3"], ["log(8, 2)", "3"], ["nCr(52, 5)", "2,598,960"], ["1.5E3", "1,500"], ["2^50", "1.12589990684 × 10¹⁵"], ["2 × 10⁻³", "0.002"], ["(2+3", "5"]]) is(text, answer);
  is("sin(π)", "0", {}, false);
  is("cos(π/3)", "0.5", {}, false);
  is("m a", "6", { m: 2, a: 3 });
  is("√2x", format(Math.SQRT2 * 3), { x: 3 });
  for (const text of ["1/0", "√(-1)", "tan 90", "5 +", "2 3", "2+3)", "<b>", "171!", "constructor", "__proto__", "a", "(".repeat(300), "x".repeat(401)]) assert.throws(() => work(text), Error, text);
  const answers = (text, name = "x", values) => solve(read(text), name, values).answers.map(value => format(value));
  for (const [text, found] of [["2x + 3 = 11", ["4"]], ["x^2 = 9", ["3", "−3"]], ["(x-2)^2 = 0", ["2"]], ["x^3-6x^2+11x-6=0", ["1", "2", "3"]], ["x^2+1=0", []], ["1/x=0", []],
    ["x+1=x", []], ["1/(x-3)=2", ["3.5"]], ["2^x=1024", ["10"]], ["x^4=0", ["0"]]]) same(answers(text), found);
  assert.equal(solve(read("2x = x + x"), "x").every, true);
  assert.equal(solve(read("sin x = 0.5"), "x").more, true);
  same(answers("F = 9/5 C + 32", "C", { F: 212 }), ["100"]);
  same(answers("d = v_0 t + a t^2 / 2", "a", { d: 20, v_0: 0, t: 2 }), ["10"]);
  for (const [, items] of common) for (const [name, text] of items) assert.ok(read(text).names.length > 1, name);
  assert.equal(format(convert(212, "temperature", "F", "C")), "100");
  assert.equal(format(convert(1, "length", "mi", "km")), "1.609344");
  for (const [kind, [, list, from, to]] of Object.entries(units)) {
    assert.ok(list[from] && list[to], kind);
    for (const unit of Object.keys(list)) assert.equal(format(convert(convert(7, kind, from, unit), kind, unit, from), 9), "7", unit);
  }
  same([.75, 1 / 3, -2.5, Math.PI, 4].map(fraction), ["3/4", "1/3", "−5/2", "", ""]);
}
console.log("Passed: School calculator math, equations, units, and saved formulas and their limits.");
console.log("Passed: School classes, work, limits, grades, pasted reading schedules, and tasks moved from Checklist.");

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
assert.match(calendarInvite(calOther, "accept", { id: crypto.randomUUID() }).error, /unavailable/);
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
const confetti = (token, value, phone) => call({app:"login", token, action:value === undefined ? "theme-get" : "theme-save", value:value === undefined ? undefined : {confetti:value}, phone});
assert.equal(confetti(themeLogin).confetti, true);
assert.equal(confetti(themeLogin, false, true).confetti, false);
assert.equal(confetti(themeLogin).confetti, true, "Phones and computers keep their own choice");
assert.equal(confetti(themeLogin, false).confetti, false);
assert.equal(confetti(themeLogin, true, true).confetti, true);
assert.equal(confetti(themeLogin).confetti, false);
assert.equal(confetti(themeLogin).theme, "dark");
assert.equal(confetti(platformOwner).confetti, true);
assert.match(confetti(themeLogin, "yes").error, /confetti/);
const sidebar = (token, value, phone) => call({app:"login", token, action:value === undefined ? "theme-get" : "theme-save", value:value === undefined ? undefined : {sidebar:value}, phone});
assert.equal(sidebar(themeLogin).sidebar, null);
assert.deepEqual(sidebar(themeLogin, ["cal","money"]).sidebar, ["cal","money"]);
assert.deepEqual(call({app:"cal", token:themeCal, action:"theme-get"}).sidebar, ["cal","money"]);
assert.equal(sidebar(themeLogin, undefined, true).sidebar, null, "Phones and computers keep their own side bar");
assert.deepEqual(sidebar(themeLogin, [], true).sidebar, []);
assert.deepEqual(sidebar(themeLogin).sidebar, ["cal","money"]);
assert.equal(sidebar(themeLogin, null).sidebar, null);
assert.deepEqual(sidebar(themeLogin, undefined, true).sidebar, []);
assert.equal(sidebar(themeLogin).theme, "dark");
assert.equal(sidebar(platformOwner).sidebar, null);
for (const bad of [["today"],["files"],["cal","cal"],"cal",{cal:true},[1]]) assert.ok(sidebar(themeLogin, bad).error, JSON.stringify(bad));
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
const sitesUser = "sites-user@example.com";
assert.match(signIn(sitesUser, "sites").error, /invite-only/);
assert.deepEqual(admin("access", { email: sitesUser, banned: false, apps: [], sitesInvited: true }), {});
const sitesToken = signIn(sitesUser, "sites").token;
assert.deepEqual(call({ app: "sites", token: sitesToken, action: "account" }), { email: sitesUser, owner: false });
assert.equal(call({ app: "sites", token: signIn("owner@example.com", "sites").token, action: "account" }).owner, true);
assert.match(call({ app: "sites", token: sitesToken, action: "list" }).error, /Invalid Sites/);
assert.match(call({ app: "money", token: sitesToken, action: "account" }).error, /Sign in/);
const podcastUser = "podcast-user@example.com";
assert.match(signIn(podcastUser, "podcast").error, /invite-only/);
assert.deepEqual(admin("access", { email: podcastUser, banned: false, apps: [], podcastInvited: true }), {});
const podcastToken = signIn(podcastUser, "podcast").token;
assert.deepEqual(call({ app: "podcast", token: podcastToken, action: "account" }), { email: podcastUser, owner: false });
assert.equal(call({ app: "podcast", token: signIn("owner@example.com", "podcast").token, action: "account" }).owner, true);
assert.match(call({ app: "podcast", token: podcastToken, action: "list" }).error, /Invalid Podcast/);
assert.match(call({ app: "sites", token: podcastToken, action: "account" }).error, /Sign in/);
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
const expiredMotivation = JSON.parse(records.get(motivationKey + ".tasks.0"));
expiredMotivation[0].claim.until = Date.now() - 1;
records.set(motivationKey + ".tasks.0", JSON.stringify(expiredMotivation));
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
assert.deepEqual(admin("role", {email: delegate, level: 1}), {});
const delegateToken = signIn(delegate, "login").token;
const delegated = (action, value) => call({ app: "login", token: delegateToken, action: "platform-admin-" + action, value });
assert.equal(delegated("list").owner, false);
assert.match(delegated("role", {email:"peer@example.com",level:1}).error, /Level 4/);
for (const action of ["audit", "audit-exports", "audit-export"]) {
  assert.match(delegated(action).error, /Level 4/);
}
assert.match(delegated("revoke", {email: "owner@example.com"}).error, /owner/);
assert.deepEqual(delegated("access", {email:"peer@example.com",banned:false,apps:["cal"]}), {});
const delegateEntry = admin("audit").entries.find(entry => entry.actor === delegate && entry.target === "peer@example.com");
assert.deepEqual(delegateEntry.details.restricted, ["cal"]);
assert.ok(admin("audit").entries.some(entry => entry.action === "Set administrator level"));
assert.deepEqual(admin("role", { email: delegate, level: 0 }), {});
assert.match(delegated("list").error, /Administrator access/);
assert.match(delegated("list").error, /Administrator access/);
admin("role", { email: delegate, level: 1 });
assert.match(delegated("pause", {apps:["cal"]}).error, /Level 2/);
assert.match(delegated("access",{email:"peer@example.com", banned:true, apps:[]}).error, /Level 4/);
assert.match(delegated("access",{email:"peer@example.com", banned:false, emailInvited:true, apps:[]}).error, /cannot change/);
assert.deepEqual(delegated("revoke", {email:"peer@example.com"}), {});
for (const level of [2, 3, 4]) {
  assert.deepEqual(admin("role", { email: delegate, level }), {});
  assert.deepEqual(admin("role", { email: "lower-admin@example.com", level: level - 1 }), {});
  assert.deepEqual(admin("role", { email: "peer-admin@example.com", level }), {});
  assert.deepEqual(delegated("revoke", { email: "lower-admin@example.com" }), {});
  assert.match(delegated("revoke", { email: "peer-admin@example.com" }).error, /below your level/);
}
admin("role", { email: delegate, level: 2 });
assert.match(delegated("revoke", { email: "peer-admin@example.com" }).error, /below your level/);
assert.deepEqual(delegated("access",{email:"peer@example.com", banned:false, emailInvited:true, apps:[]}), {});
assert.match(delegated("access",{email:"peer@example.com", banned:false, emailInvited:false, apps:[]}).error, /cannot change/);
assert.match(delegated("pause", {apps:["cal","checklist","files"]}).error, /up to two/);
assert.deepEqual(delegated("pause", {apps:["cal","files"]}), {});
assert.match(delegated("maintenance", {disabled:true}).error, /Level 4/);
admin("role", { email: delegate, level: 3 });
assert.deepEqual(delegated("access",{email:"peer@example.com", banned:false, emailInvited:false, apps:[]}), {});
assert.match(delegated("maintenance", {disabled:true}).error, /Level 4/);
assert.deepEqual(admin("maintenance", {disabled:true}), {});
assert.match(call({app:"schedule", action:"poll-read"}).error, /temporarily disabled/);
assert.match(call({app:"login", token:delegateToken, action:"list"}).error, /temporarily disabled/);
assert.match(signIn("new@example.com", "login").error, /temporarily disabled/);
assert.ok(signIn(delegate,"login").token);
assert.equal(delegated("list").maintenance, true);
assert.match(delegated("maintenance", {disabled:false}).error, /Level 4/);
assert.deepEqual(admin("maintenance", {disabled:false}), {});
assert.deepEqual(delegated("list").paused.sort(), ["cal","files"]);
admin("pause", {apps:[]});
admin("role", { email: delegate, level: 4 });
assert.ok(delegated("audit").entries.length > 0);
assert.deepEqual(delegated("audit-exports").exports, []);
const sharedAuditWith = [];
let driveEmail = "other@example.com";
let sharingFails = true;
let sheetNumber = 0;
context.UrlFetchApp = { fetch(url, options) {
  const result = body => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(body) });
  // Like Google, refuse the email lookup: the shared sign-in's Drive token only covers Drive.
  if (url.endsWith("/userinfo")) return { getResponseCode: () => 401, getContentText: () => "{}" };
  if (url.includes("/drive/v3/about?")) return result({ user: { emailAddress: driveEmail } });
  if (url.includes("/upload/")) {
    assert.match(options.payload, /Administrator","Action","Target","Details"/);
    assert.match(options.payload, /Opened user management/);
    assert.match(url, /ignoreDefaultVisibility=true/);
    if (!sharingFails) properties(records).setProperties(context.platformAuditEntry_(delegate, "Action during export"));
    return result({ id: "test-sheet-" + ++sheetNumber });
  }
  assert.match(url, /\/test-sheet-[12]\/permissions/);
  const { emailAddress, role } = JSON.parse(options.payload);
  assert.equal(role, "reader");
  sharedAuditWith.push(emailAddress);
  if (sharingFails && emailAddress === "peer-admin@example.com") return { getResponseCode: () => 403 };
  return result({});
} };
const auditExport = { driveToken: "test-drive-token-for-audit-export" };
assert.match(delegated("audit-export", auditExport).error, /account you use/);
assert.equal(sharedAuditWith.length, 0);
driveEmail = delegate;
assert.deepEqual(delegated("audit-export", auditExport).failed, ["peer-admin@example.com"]);
assert.ok(admin("audit").entries.some(entry => entry.action === "Disabled CM Apps"));
sharingFails = false;
sharedAuditWith.length = 0;
assert.deepEqual(delegated("audit-export", auditExport).failed, []);
assert.deepEqual(sharedAuditWith.sort(), ["owner@example.com", "peer-admin@example.com"]);
assert.ok(admin("audit-exports").exports.some(entry => entry.id === "test-sheet-2"));
assert.deepEqual(admin("audit").entries.map(entry => entry.action), ["Action during export"]);
assert.match(context.platformAuditCsv_([{ target: "=1+1" }]), /"'=1\+1"/);
assert.match(delegated("role", {email:"junior@example.com",level:3}).error, /Only the owner/);
assert.deepEqual(delegated("role", {email:"junior@example.com",level:2}), {});
assert.deepEqual(delegated("role", {email:"junior@example.com",level:0}), {});
for (const [operation, fields] of [["access", { banned: false, apps: ["cal"] }], ["revoke", {}], ["delete", { confirm: delegate }], ["role", { level: 2 }]]) {
  assert.match(delegated(operation, { email: delegate.toUpperCase(), ...fields }).error, /your own account/);
  assert.match(admin(operation, { email: "OWNER@example.com", ...fields }).error, /other than the owner/);
}
const importEmail = "owner@example.com";
const importChecklist = signIn(importEmail, "checklist").token;
const importMotivation = signIn(importEmail, "motivation").token;
const checklistSource = crypto.randomUUID();
const checklistDone = crypto.randomUUID();
for (const [id, title] of [[checklistSource, "Clean the desk"], [checklistDone, "Already finished"]]) {
  call({token:importChecklist, action:"add", value:{id, title}});
}
call({token:importChecklist, action:"complete", value:checklistDone});
const importing = (action, value) => call({app:"motivation", token:importMotivation, action:"motivation-"+action, value});
assert.ok(importing("checklist").tasks.some(task => task.id === checklistSource));
assert.ok(!importing("checklist").tasks.some(task => task.id === checklistDone));
assert.match(importing("import", {entries:[{id:checklistSource,points:7},{id:checklistDone,points:7}]}).error, /available/);
assert.equal(importing("list").tasks.length, 0);
assert.equal(importing("import", {entries:[{id:checklistSource,points:7}]}).tasks[0].points, 7);
assert.ok(call({token:importChecklist, action:"list"}).tasks.some(task => task.id === checklistSource));
assert.match(importing("import", {entries:[{id:checklistSource,points:7}]}).error, /available/);
const restrictedToolsEmail = "restricted-tools@example.com";
const restrictedToolsToken = signIn(restrictedToolsEmail, "login").token;
const toolsRequest = (action, value) => call({app:"login", token:restrictedToolsToken, action, value});
const restrictedBill = {id:crypto.randomUUID(),type:"bill",title:"Test bill",amount:500,day:"2026-12-10",frequency:"once",lead:0};
const restrictedErrand = {id:crypto.randomUUID(),type:"errand",title:"Test errand",day:"2026-12-10",priority:"Normal"};
assert.ok(toolsRequest("everyday-save", restrictedBill).item);
assert.ok(toolsRequest("everyday-save", restrictedErrand).item);
assert.deepEqual(admin("access",{email:restrictedToolsEmail,banned:false,apps:["money","planning","spaces"]}), {});
assert.deepEqual(toolsRequest("everyday-list").items.map(item=>item.type), ["errand"]);
assert.match(toolsRequest("everyday-pay",{id:restrictedBill.id}).error,/access/);
assert.match(toolsRequest("planning-list").error,/access/);
assert.match(toolsRequest("spaces-list").error,/access/);
assert.deepEqual(admin("invites",{email:restrictedToolsEmail,emailInvited:true}), {});
const afterInvite = admin("list").accounts.find(account=>account.email===restrictedToolsEmail);
assert.equal(afterInvite.emailInvited,true);
assert.deepEqual(afterInvite.restricted,["money","planning","spaces"]);
assert.equal(toolsRequest("theme-get").appAccess.money,false);
assert.match(delegated("allow-recreation", {email:managedEmail}).error, /Only the owner/);
assert.deepEqual(admin("allow-recreation", {email:managedEmail}), {});
assert.match(call({token:freshManaged,action:"list"}).error, /Sign in/);
assert.match(signIn(managedEmail).error, /invite-only/);
admin("invites", {email:managedEmail,checklistInvited:true});
const recreated = signIn(managedEmail).token;
assert.equal(call({token:recreated,action:"list"}).tasks.length,0);
assert.ok(admin("audit").entries.some(entry=>entry.action==="Allowed account recreation" && entry.target===managedEmail));
const requesterEmail = "invite-requester@example.com";
const requesterToken = signIn(requesterEmail, "login").token;
const requestInvite = (action, value) => call({app:"login", token:requesterToken, action:"invite-request-"+action, value});
assert.deepEqual(requestInvite("create",{app:"email"}),{status:"pending"});
assert.deepEqual(requestInvite("create",{app:"email"}),{status:"pending"});
assert.equal(admin("list").invitationRequests.filter(request=>request.email===requesterEmail).length,1);
admin("role",{email:delegate,level:1});
assert.equal(delegated("list").invitationRequests,undefined);
assert.match(delegated("invite-request",{email:requesterEmail,app:"email",decision:"approve"}).error,/Level 2/);
admin("role",{email:delegate,level:2});
assert.deepEqual(delegated("invite-request",{email:requesterEmail,app:"email",decision:"approve"}),{});
assert.ok(signIn(requesterEmail,"email").token);
assert.equal(requestInvite("list").requests.find(request=>request.app==="email").status,"granted");
assert.ok(!admin("list").invitationRequests.some(request=>request.email===requesterEmail));
assert.deepEqual(requestInvite("create",{app:"motivation"}),{status:"pending"});
assert.deepEqual(delegated("invite-request",{email:requesterEmail,app:"motivation",decision:"decline"}),{});
assert.equal(requestInvite("list").requests.find(request=>request.app==="motivation").status,"declined");
assert.ok(admin("audit").entries.some(entry=>entry.actor===delegate && entry.action==="Approved invitation request"));
const uninvitedEmail = "no-app-invitations@example.com";
const uninvited = signIn(uninvitedEmail, "login", false).token;
const uninvitedAction = (action, value) => call({app:"login",token:uninvited,action,value});
assert.ok(uninvited);
assert.ok(Object.values(uninvitedAction("theme-get").appAccess).every(access => !access));
for (const app of ["cal","checklist","messaging","schedule","email","motivation"]) {
  assert.match(signIn(uninvitedEmail, app, false).error, /invite-only/);
  assert.match(uninvitedAction("app-session", {target:app}).error, /invite-only/);
}
for (const action of ["planning-list","everyday-list","spaces-list","files-grant","list"]) {
  assert.match(uninvitedAction(action).error, /invite-only/);
}
assert.equal(uninvitedAction("invite-request-list").requests.length, vm.runInContext("Object.keys(PLATFORM_INVITABLE).length", context));
assert.deepEqual(uninvitedAction("invite-request-create", {app:"cal"}), {status:"pending"});
assert.deepEqual(admin("invite-request", {email:uninvitedEmail,app:"cal",decision:"approve"}), {});
assert.equal(uninvitedAction("theme-get").appAccess.cal,true);
assert.ok(signIn(uninvitedEmail,"cal",false).token);
assert.match(signIn(uninvitedEmail,"checklist",false).error,/invite-only/);
assert.deepEqual(admin("invites", {email:uninvitedEmail,calInvited:false}), {});
assert.equal(uninvitedAction("theme-get").appAccess.cal,false);
assert.match(uninvitedAction("invite-request-create", {app:"search"}).error, /invite-only app/);
assert.ok(!uninvitedAction("invite-request-list").requests.some(item=>item.app==="search"));
for (const app of ["cal","checklist"]) admin("invites",{email:uninvitedEmail,[app+"Invited"]:true});
assert.equal(uninvitedAction("theme-get").appAccess.search,false);
assert.match(uninvitedAction("spaces-search",{query:"test"}).error,/three apps/);
admin("invites",{email:uninvitedEmail,planningInvited:true});
assert.equal(uninvitedAction("theme-get").appAccess.search,true);
assert.deepEqual(uninvitedAction("spaces-search",{query:"test"}).items,[]);
assert.match(uninvitedAction("spaces-list").error,/invite-only/);
admin("pause",{apps:["cal"]});
assert.equal(uninvitedAction("theme-get").appAccess.search,false);
admin("pause",{apps:[]});
admin("access",{email:uninvitedEmail,banned:false,apps:["search"]});
assert.equal(uninvitedAction("theme-get").appAccess.search,false);
const capacityEmail = "motivation-capacity@example.com";
admin("invites",{email:capacityEmail,motivationInvited:true});
const capacityToken = signIn(capacityEmail,"motivation").token;
const capacity = (action,value) => call({app:"motivation",token:capacityToken,action:"motivation-"+action,value});
const capacityKey = "motivation." + context.emailDigest_(capacityEmail);
const legacyTask = {id:crypto.randomUUID(),title:"Existing task",points:5};
records.set(capacityKey,JSON.stringify({goals:{daily:15,weekly:50,monthly:100},scores:{},tasks:[legacyTask]}));
assert.equal(capacity("list").tasks[0].title, "Existing task");
for (let i=1;i<50;i++) assert.equal(capacity("create",{id:crypto.randomUUID(),title:"Task "+i,points:2}).tasks.length,i+1);
assert.equal(capacity("list").tasks.length,50);
assert.equal(capacity("list").goals.daily,15);
assert.match(capacity("create",{id:crypto.randomUUID(),title:"One too many",points:2}).error,/50 tasks/);
assert.equal(capacity("remove",{id:legacyTask.id}).tasks.length,49);
// The storage service holds bulkier records. Only this backend's own key is confirmed.
const cloudStore = context.cloudStore_();
cloudStore.setProperties({ "test.one.a": "1", "test.one.b": "2", "test.two.a": "3" });
assert.equal(cloudStore.getProperty("test.one.a"), "1");
assert.equal(cloudStore.getProperty("test.none"), null);
assert.deepEqual({ ...cloudStore.getProperties("test.one.", "test.two.") }, { "test.one.a": "1", "test.one.b": "2", "test.two.a": "3" });
cloudStore.update({ removePrefix: ["test.one."], remove: ["test.two.a"], set: { "test.one.c": "4" } });
assert.deepEqual({ ...cloudStore.getProperties("test.") }, { "test.one.c": "4" });
cloudStore.deleteProperty("test.one.c");
assert.equal(cloud.size, 0);
storageDown = true;
assert.throws(() => cloudStore.getProperties("test."), /can’t be reached/);
storageDown = false;
console.log("Passed: the storage service calls and outages.");
const cardsEmail = "flashcards-user@example.com";
assert.match(signIn(cardsEmail,"flashcards",false).error,/invite-only/);
admin("invites",{email:cardsEmail,flashcardsInvited:true});
const cardsToken = signIn(cardsEmail,"flashcards",false).token;
const cards = (action,value) => call({app:"flashcards",token:cardsToken,action:"flashcards-"+action,value});
const cardKeys = () => [...cloud.keys()].filter(key=>key.startsWith("flashcards."));
const makeCard = (id,text) => ({id:"card"+String(id).padStart(4,"0"),front:"Front "+id,back:text || "Back "+id});
assert.deepEqual(cards("list").decks,[]);
assert.equal(cards("list").notes,false);
assert.match(cards("notes").error,/invite-only/);
const deckId = crypto.randomUUID();
const smallDeck = {id:deckId,revision:null,title:" Spanish ",cards:[makeCard(1),makeCard(2)]};
const savedDeck = cards("save",smallDeck).deck;
assert.equal(savedDeck.title,"Spanish");
assert.deepEqual(savedDeck.cards[0],{...makeCard(1),step:0,due:""});
assert.match(cards("save",smallDeck).error,/changed somewhere else/);
for (const bad of [{title:""},{cards:[]},{cards:[makeCard(1),makeCard(1)]},{cards:[{...makeCard(1),front:" "}]},{cards:[makeCard(1,"x".repeat(601))]},{cards:[null]},{cards:Array.from({length:201},(_,id)=>makeCard(id))}]) {
  assert.ok(cards("save",{...smallDeck,id:crypto.randomUUID(),...bad}).error,JSON.stringify(bad).slice(0,80));
}
// A known card comes back tomorrow, and knowing it again today doesn't push it further away.
const studied = cards("progress",{id:deckId,results:[["card0001",true],["card0001",true],["card0002",true],["card0002",false],["gone",true]]});
assert.deepEqual(studied.deck.cards.map(card=>[card.step,card.due]),[[1,context.planningShift_(studied.today,1)],[0,studied.today]]);
assert.equal(studied.deck.revision,savedDeck.revision);
assert.match(cards("progress",{id:deckId,results:[["card0001","yes"]]}).error,/Invalid/);
// Editing keeps what was learned. Long decks use several pages, and shrinking one clears the pages it left.
const longCards = [{...makeCard(1),back:"New back"},...Array.from({length:149},(_,id)=>makeCard(id+10,"é".repeat(90)))];
const longDeck = cards("save",{...smallDeck,revision:savedDeck.revision,cards:longCards}).deck;
assert.equal(longDeck.cards[0].step,1);
assert.equal(longDeck.cards.length,150);
assert.deepEqual(cards("list").decks[0],longDeck);
assert.equal(cards("progress",{id:deckId,results:longCards.map(card=>[card.id,true])}).deck.cards[149].step,1);
assert.equal(cards("save",{...smallDeck,revision:longDeck.revision}).deck.cards.length,2);
assert.equal(cardKeys().length,1);
assert.ok(![...records.keys()].some(key=>key.startsWith("flashcards.")));
storageDown = true;
assert.match(cards("list").error,/can’t be reached/);

storageDown = false;
// The service only accepts the key that this backend made.
const confirmKey = key => call({app:"login",action:"storage-confirm",value:{hash:crypto.createHash("sha256").update(key).digest("hex")}});
assert.deepEqual(confirmKey(records.get("storage.key")),{confirmed:true});
assert.deepEqual(confirmKey("0".repeat(64)),{confirmed:false});
assert.deepEqual(call({app:"login",action:"storage-confirm"}),{confirmed:false});
const otherCards = signIn("owner@example.com","flashcards").token;
assert.deepEqual(call({app:"flashcards",token:otherCards,action:"flashcards-list"}).decks,[]);
assert.match(call({app:"flashcards",token:otherCards,action:"flashcards-progress",value:{id:deckId,results:[["card0001",true]]}}).error,/deleted/);
assert.equal(call({app:"flashcards",token:cardsToken,action:"account"}).email,cardsEmail);
assert.match(call({app:"flashcards",token:cardsToken,action:"planning-list"}).error,/Choose a deck/);
context.platformDeletePrivateData_(properties(records),cardsEmail);
assert.equal(cardKeys().length,0);
admin("invites",{email:cardsEmail,flashcardsInvited:false});
assert.match(cards("list").error,/invite-only/);
console.log("Passed: private flashcard decks, spaced review, the storage service and account deletion.");
const inventoryEmail = "inventory-user@example.com";
assert.match(signIn(inventoryEmail,"inventory",false).error,/invite-only/);
admin("invites",{email:inventoryEmail,inventoryInvited:true,filesInvited:true,homeInvited:true});
const inventoryHub = signIn(inventoryEmail,"login",false).token;
const inventorySession = call({app:"login",token:inventoryHub,action:"app-session",value:{target:"inventory"}});
const inventory = (action,value) => call({app:"inventory",token:inventorySession.token,action:"inventory-"+action,value});
const inventoryItem = {id:crypto.randomUUID(),revision:null,title:"Toolbox",location:"Garage",category:"Tools",notes:"Top shelf",count:1};
assert.match(inventory("save",{...inventoryItem,file:"https://example.com/manual"}).error,/files.charlesmaus.com/);
assert.equal(inventory("save",{...inventoryItem,file:"https://files.charlesmaus.com/library/manual"}).items.length,1);
const storedInventory = inventory("list").items[0];
assert.equal(storedInventory.title,"Toolbox");
assert.equal(storedInventory.loose,1);
assert.equal(inventory("save",inventoryItem).items.length,1); // The same new item again, after a lost answer.
assert.match(inventory("save",{...inventoryItem,title:"Other"}).error,/changed/);
const otherInventory = signIn("owner@example.com","inventory").token;
assert.deepEqual(call({app:"inventory",token:otherInventory,action:"inventory-list"}).items,[]);
{
  // Rooms, shelves and slots.
  const uuid = () => crypto.randomUUID();
  const room = uuid(), garage = uuid(), shelf = uuid(), slotIds = [uuid(),uuid(),uuid()];
  assert.equal(inventory("place-save",{kind:"room",id:room,name:"Kitchen"}).places.rooms[0].name,"Kitchen");
  inventory("place-save",{kind:"room",id:garage,name:"Garage"});
  const pantry = {kind:"shelf",id:shelf,parent:room,name:"Pantry",slots:slotIds};
  assert.match(inventory("place-save",{...pantry,parent:uuid()}).error,/Choose a room/);
  assert.match(inventory("place-save",{...pantry,slots:Array.from({length:51},uuid)}).error,/up to 50/);
  inventory("place-save",pantry);
  const kitchen = inventory("place-save",pantry).places.rooms[0]; // Twice, as after a lost answer.
  assert.deepEqual(kitchen.shelves[0].slots.map(slot=>slot.name),["Slot 1","Slot 2","Slot 3"]);
  const slotCodes = kitchen.shelves[0].slots.map(slot=>slot.code);
  assert.ok(new Set(slotCodes).size===3 && slotCodes.every(code=>/^S-[2-9A-HJKMNP-Z]{6}$/.test(code)));
  // Barcodes: 12 and 13 digits are the same product, and each one belongs to a single thing.
  const soup = {id:uuid(),revision:null,title:"Soup",barcodes:["0012345678905"," 012345678905"],count:4,slot:slotIds[0]};
  const find = id => inventory("list").items.find(item=>item.id===id);
  assert.equal(inventory("save",soup).error,undefined);
  assert.deepEqual([find(soup.id).barcodes,find(soup.id).slots,find(soup.id).loose],[["012345678905"],{[slotIds[0]]:4},0]);
  assert.match(inventory("save",{id:uuid(),title:"Beans",barcodes:["012345678905"],count:1}).error,/belongs to Soup/);
  assert.match(inventory("save",{id:uuid(),title:"Beans",barcodes:[slotCodes[1].toLowerCase()],count:1}).error,/Kitchen › Pantry › Slot 2/);
  assert.match(inventory("save",{id:uuid(),title:"Beans",count:1.5}).error,/how many/);
  assert.match(inventory("place-save",{kind:"slot",id:slotIds[1],name:"Slot 2",code:"012345678905"}).error,/belongs to Soup/);
  assert.equal(inventory("place-save",{kind:"slot",id:slotIds[1],name:"Top left",code:"STICKER 7"}).places.rooms[0].shelves[0].slots[1].code,"STICKER 7");
  // Adding, moving and removing. Trying again after a lost answer counts once.
  const op = uuid();
  inventory("stock",{op,id:soup.id,count:2,to:slotIds[1]});
  inventory("stock",{op,id:soup.id,count:2,to:slotIds[1]});
  assert.deepEqual(find(soup.id).slots,{[slotIds[0]]:4,[slotIds[1]]:2});
  assert.match(inventory("stock",{op:uuid(),id:soup.id,count:3,from:slotIds[1]}).error,/Only 2 are in this slot/);
  assert.match(inventory("stock",{op:uuid(),id:soup.id,count:1,from:""}).error,/None/);
  assert.match(inventory("stock",{op:uuid(),id:soup.id,count:1,to:uuid()}).error,/slot was deleted/);
  assert.match(inventory("stock",{op:uuid(),id:soup.id,count:0,to:""}).error,/from 1/);
  assert.match(inventory("stock",{op:uuid(),id:soup.id,count:1}).error,/two different/);
  assert.match(inventory("stock",{op:uuid(),id:uuid(),count:1,to:""}).error,/item was deleted/);
  inventory("stock",{op:uuid(),id:soup.id,count:2,from:slotIds[1],to:""});
  inventory("stock",{op:uuid(),id:soup.id,count:1,from:""});
  assert.deepEqual([find(soup.id).slots,find(soup.id).loose],[{[slotIds[0]]:4},1]);
  // An audit replaces the counts, including things that weren't listed, and keeps the difference.
  const audited = inventory("audit",{op:uuid(),slot:slotIds[0],counts:{[soup.id]:3,[storedInventory.id]:1}});
  assert.equal(audited.places.rooms[0].shelves[0].slots[0].checked,context.planningDay_());
  assert.deepEqual(audited.log.slice(0,2).map(({title,was,count})=>[title,was,count]),[["Toolbox",0,1],["Soup",4,3]]);
  assert.equal(inventory("audit",{op:uuid(),slot:slotIds[0],counts:{[soup.id]:3}}).log[0].item,undefined);
  assert.match(inventory("audit",{op:uuid(),slot:slotIds[0],counts:{[soup.id]:-1}}).error,/from 0/);
  assert.match(inventory("audit",{op:uuid(),slot:"",counts:{}}).error,/Choose a slot/);
  // A shelf can move to another room, and deleting it keeps what was on it.
  const moved = inventory("place-save",{...pantry,parent:garage,slots:[uuid()]}).places.rooms;
  assert.deepEqual(moved.map(one=>one.shelves.length),[0,1]);
  assert.equal(moved[1].shelves[0].slots[3].name,"Slot 4");
  inventory("place-delete",{id:garage});
  assert.deepEqual([find(soup.id).slots,find(soup.id).loose,find(storedInventory.id).loose],[{},4,2]);
  assert.deepEqual(inventory("list").places.rooms.map(one=>one.name),["Kitchen"]);
  storageDown = true;
  assert.match(inventory("list").error,/reached right now/);
  storageDown = false;
  inventory("delete",{id:soup.id,revision:find(soup.id).revision});
  inventory("place-delete",{id:room});
  // Items from before there were shelves move to the storage service once, with their count.
  const oldId = uuid(), oldKey = context.inventoryPrefix_(inventoryEmail)+oldId;
  records.set(oldKey,JSON.stringify({id:oldId,revision:"old",title:"Ladder",location:"Shed",category:"",notes:"",file:"",maintenanceId:"",quantity:3}));
  storageDown = true;
  assert.match(inventory("list").error,/reached right now/);
  assert.ok(records.has(oldKey));
  storageDown = false;
  inventory("list");
  assert.ok(!records.has(oldKey));
  assert.deepEqual([find(oldId).loose,find(oldId).location,find(oldId).barcodes],[3,"Shed",[]]);
  assert.equal(inventory("save",{...find(oldId),title:"Tall ladder"}).items.find(item=>item.id===oldId).loose,3);
  inventory("delete",{id:oldId,revision:find(oldId).revision});
  cloud.set(context.inventoryPrefix_("gone@example.com")+"places","{}");
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(),"Gone@example.com");
  assert.ok(!cloud.has(context.inventoryPrefix_("gone@example.com")+"places"));
}
const lastInventory = inventory("list").items[0];
assert.deepEqual(inventory("delete",{id:lastInventory.id,revision:lastInventory.revision}).items,[]);
context.cloudStore_().update({removePrefix:[context.inventoryPrefix_(inventoryEmail)]});
admin("invites",{email:inventoryEmail,inventoryInvited:false});
assert.match(inventory("list").error,/invite-only/);
const documentUser = "document-user@example.com";
const documentHub = signIn(documentUser, "login", false).token;
const documentSession = () => call({app:"login",token:documentHub,action:"app-session",value:{target:"document"}});
assert.match(documentSession().error, /invite-only/);
assert.deepEqual(admin("invites",{email:documentUser,documentInvited:true}),{});
const documentToken = documentSession().token;
const checkDocument = () => call({app:"document",token:documentToken,action:"account"});
assert.equal(checkDocument().email, documentUser);
assert.deepEqual(admin("access",{email:documentUser,banned:false,apps:["document"]}),{});
assert.match(checkDocument().error,/temporarily restricted/);
assert.deepEqual(admin("access",{email:documentUser,banned:false,apps:[]}),{});
assert.equal(checkDocument().email, documentUser);
assert.deepEqual(admin("invites",{email:documentUser,documentInvited:false}),{});
assert.match(checkDocument().error,/invite-only/);
const spreadsheetUser = "spreadsheet-user@example.com";
const spreadsheetHub = signIn(spreadsheetUser, "login", false).token;
const spreadsheetSession = () => call({app:"login",token:spreadsheetHub,action:"app-session",value:{target:"spreadsheet"}});
assert.match(spreadsheetSession().error, /invite-only/);
assert.deepEqual(admin("invites",{email:spreadsheetUser,spreadsheetInvited:true}),{});
const spreadsheetToken = spreadsheetSession().token;
const checkSpreadsheet = () => call({app:"spreadsheet",token:spreadsheetToken,action:"account"});
assert.equal(checkSpreadsheet().email, spreadsheetUser);
assert.deepEqual(admin("access",{email:spreadsheetUser,banned:false,apps:["spreadsheet"]}),{});
assert.match(checkSpreadsheet().error,/temporarily restricted/);
assert.deepEqual(admin("access",{email:spreadsheetUser,banned:false,apps:[]}),{});
assert.equal(checkSpreadsheet().email, spreadsheetUser);
assert.deepEqual(admin("invites",{email:spreadsheetUser,spreadsheetInvited:false}),{});
assert.match(checkSpreadsheet().error,/invite-only/);
// Sharing a file or event grants its app, but never overrides an administrator.
const autoAccount = email => JSON.parse(records.get(context.platformUserKey_(email)) || "{}");
const shareUser = "share-owner@example.com";
for (const app of ["document", "spreadsheet", "presentation"]) {
  admin("invites", {email:shareUser, [app + "Invited"]:true});
  const token = call({app:"login",token:signIn(shareUser,"login",false).token,action:"app-session",value:{target:app}}).token;
  const share = (...emails) => call({app,token,action:"share-invite",value:{emails}});
  const editor = "new-" + app + "-editor@example.com";
  assert.deepEqual(share(editor.toUpperCase()), {});
  assert.ok(signIn(editor,app,false).token);
  assert.equal(autoAccount(editor).calInvited, undefined);
  assert.ok(admin("audit").entries.some(entry=>entry.action==="Automatic app invitation" && entry.actor===shareUser &&
    entry.target.toLowerCase()===editor && entry.details.app===app));
  admin("invites", {email:editor, [app + "Invited"]:false});
  assert.deepEqual(share(editor), {});
  assert.match(signIn(editor,app,false).error, /invite-only/);
  const banned = "banned-" + app + "@example.com", limited = "limited-" + app + "@example.com";
  admin("access", {email:banned,banned:true,apps:[]});
  admin("access", {email:limited,banned:false,apps:[app]});
  assert.deepEqual(share(banned, limited), {});
  assert.ok(!autoAccount(banned)[app + "Invited"] && !autoAccount(limited)[app + "Invited"]);
  assert.match(share("not-an-email").error, /valid editor/);
  assert.match(share().error, /valid editor/);
  admin("invites", {email:shareUser, [app + "Invited"]:false});
  assert.match(share("late@example.com").error, /invite-only/);
}
// Citations is invite-only, uses Drive, and never shares files.
const citer = "citations-user@example.com";
const citerHub = signIn(citer,"login",false).token;
const citations = () => call({app:"login",token:citerHub,action:"app-session",value:{target:"citations"}});
assert.match(citations().error,/invite-only/);
assert.deepEqual(admin("invites",{email:citer,citationsInvited:true}),{});
const citerToken = citations().token;
assert.equal(call({app:"citations",token:citerToken,action:"account"}).email,citer);
assert.match(call({app:"citations",token:citerToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Citations/);
assert.match(call({app:"document",token:citerToken,action:"account"}).error,/Sign in/);
admin("invites",{email:citer,citationsInvited:false});
assert.match(call({app:"citations",token:citerToken,action:"account"}).error,/invite-only/);
// PDF tools is invite-only too, uses Drive, and never shares files.
const pdfUser = "pdf-user@example.com";
const pdfHub = signIn(pdfUser,"login",false).token;
const pdfTools = () => call({app:"login",token:pdfHub,action:"app-session",value:{target:"pdf"}});
assert.match(pdfTools().error,/invite-only/);
assert.deepEqual(admin("invites",{email:pdfUser,pdfInvited:true}),{});
const pdfToken = pdfTools().token;
assert.equal(call({app:"pdf",token:pdfToken,action:"account"}).email,pdfUser);
assert.match(call({app:"pdf",token:pdfToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Pdf/);
admin("invites",{email:pdfUser,pdfInvited:false});
assert.match(call({app:"pdf",token:pdfToken,action:"account"}).error,/invite-only/);
// Scanner works the same way.
const scannerUser = "scanner-user@example.com";
const scannerHub = signIn(scannerUser,"login",false).token;
const scannerApp = () => call({app:"login",token:scannerHub,action:"app-session",value:{target:"scanner"}});
assert.match(scannerApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:scannerUser,scannerInvited:true}),{});
const scannerToken = scannerApp().token;
assert.equal(call({app:"scanner",token:scannerToken,action:"account"}).email,scannerUser);
assert.match(call({app:"scanner",token:scannerToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Scanner/);
admin("invites",{email:scannerUser,scannerInvited:false});
assert.match(call({app:"scanner",token:scannerToken,action:"account"}).error,/invite-only/);
// Compare works that way too.
const compareUser = "compare-user@example.com";
const compareHub = signIn(compareUser,"login",false).token;
const compareApp = () => call({app:"login",token:compareHub,action:"app-session",value:{target:"compare"}});
assert.match(compareApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:compareUser,compareInvited:true}),{});
const compareToken = compareApp().token;
assert.equal(call({app:"compare",token:compareToken,action:"account"}).email,compareUser);
assert.match(call({app:"compare",token:compareToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Compare/);
admin("invites",{email:compareUser,compareInvited:false});
assert.match(call({app:"compare",token:compareToken,action:"account"}).error,/invite-only/);
// File converter is invite-only and doesn't use Drive.
const convertUser = "convert-user@example.com";
const convertHub = signIn(convertUser,"login",false).token;
const converter = () => call({app:"login",token:convertHub,action:"app-session",value:{target:"convert"}});
assert.match(converter().error,/invite-only/);
assert.deepEqual(admin("invites",{email:convertUser,convertInvited:true}),{});
const convertToken = converter().token;
assert.equal(call({app:"convert",token:convertToken,action:"account"}).email,convertUser);
assert.match(call({app:"convert",token:convertToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Convert/);
admin("invites",{email:convertUser,convertInvited:false});
assert.match(call({app:"convert",token:convertToken,action:"account"}).error,/invite-only/);
// Digital signs has its own server, which only asks who someone is.
const signsUser = "signs-user@example.com";
assert.match(signIn(signsUser, "signs").error, /invite-only/);
assert.deepEqual(admin("invites",{email:signsUser,signsInvited:true}),{});
const signsToken = signIn(signsUser, "signs").token;
assert.deepEqual(call({app:"signs",token:signsToken,action:"account"}),{email:signsUser});
assert.match(call({app:"signs",token:signsToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Signs/);
admin("invites",{email:signsUser,signsInvited:false});
assert.match(call({app:"signs",token:signsToken,action:"account"}).error,/invite-only/);
// So does Photo editor.
const photoUser = "photo-user@example.com";
const photoHub = signIn(photoUser,"login",false).token;
const photoApp = () => call({app:"login",token:photoHub,action:"app-session",value:{target:"photo"}});
assert.match(photoApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:photoUser,photoInvited:true}),{});
const photoToken = photoApp().token;
assert.equal(call({app:"photo",token:photoToken,action:"account"}).email,photoUser);
assert.match(call({app:"photo",token:photoToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Photo/);
admin("invites",{email:photoUser,photoInvited:false});
assert.match(call({app:"photo",token:photoToken,action:"account"}).error,/invite-only/);
// Video works the same way.
const videoUser = "video-user@example.com";
const videoHub = signIn(videoUser,"login",false).token;
const videoApp = () => call({app:"login",token:videoHub,action:"app-session",value:{target:"video"}});
assert.match(videoApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:videoUser,videoInvited:true}),{});
const videoToken = videoApp().token;
assert.equal(call({app:"video",token:videoToken,action:"account"}).email,videoUser);
assert.match(call({app:"video",token:videoToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Video/);
admin("invites",{email:videoUser,videoInvited:false});
assert.match(call({app:"video",token:videoToken,action:"account"}).error,/invite-only/);
// So does Audio studio.
const audioUser = "audio-user@example.com";
const audioHub = signIn(audioUser,"login",false).token;
const audioApp = () => call({app:"login",token:audioHub,action:"app-session",value:{target:"audio"}});
assert.match(audioApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:audioUser,audioInvited:true}),{});
const audioToken = audioApp().token;
assert.equal(call({app:"audio",token:audioToken,action:"account"}).email,audioUser);
assert.match(call({app:"audio",token:audioToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Audio/);
admin("invites",{email:audioUser,audioInvited:false});
assert.match(call({app:"audio",token:audioToken,action:"account"}).error,/invite-only/);
const beatsUser = "beats-user@example.com";
const beatsHub = signIn(beatsUser,"login",false).token;
const beatsApp = () => call({app:"login",token:beatsHub,action:"app-session",value:{target:"beats"}});
assert.match(beatsApp().error,/invite-only/);
assert.deepEqual(admin("invites",{email:beatsUser,beatsInvited:true}),{});
const beatsToken = beatsApp().token;
assert.equal(call({app:"beats",token:beatsToken,action:"account"}).email,beatsUser);
assert.match(call({app:"beats",token:beatsToken,action:"share-invite",value:{emails:["x@example.com"]}}).error,/Invalid Beats/);
admin("invites",{email:beatsUser,beatsInvited:false});
assert.match(call({app:"beats",token:beatsToken,action:"account"}).error,/invite-only/);
const asker = "asked-first@example.com";
const askerToken = signIn(asker,"login",false).token;
const ask = app => call({app:"login",token:askerToken,action:"invite-request-create",value:{app}});
ask("cal"); ask("document");
admin("invite-request", {email:asker,app:"document",decision:"decline"});
context.platformAutoInvite_(properties(records), shareUser, [asker], "document");
assert.ok(!autoAccount(asker).documentInvited);
context.platformAutoInvite_(properties(records), shareUser, [asker], "cal");
assert.equal(autoAccount(asker).calInvited, true);
assert.ok(!admin("list").invitationRequests.some(request=>request.email===asker));
const oldGuest = "old-calendar-guest@example.com";
const calHost = signIn("calendar-host@example.com","cal").token;
const hostEvent = {...event,id:crypto.randomUUID(),revision:null,title:"Auto access"};
assert.ok(cal("calendar-save",hostEvent,calHost).event);
assert.equal(cal("calendar-invite-add",{eventId:hostEvent.id,email:oldGuest},calHost).invites.length,1);
assert.equal(autoAccount(oldGuest).calInvited, true);
records.delete(context.platformUserKey_(oldGuest)); // As if invited before this rule existed.
assert.ok(signIn(oldGuest,"cal",false).token);
admin("invites",{email:oldGuest,calInvited:false});
assert.match(signIn(oldGuest,"cal",false).error,/invite-only/);
const decliner = "calendar-decliner@example.com";
const declinedInvite = cal("calendar-invite-add",{eventId:hostEvent.id,email:decliner},calHost).invites.find(invite=>invite.email===decliner);
cal("calendar-invite-decline",{id:declinedInvite.id},signIn(decliner,"cal",false).token);
records.delete(context.platformUserKey_(decliner));
assert.match(signIn(decliner,"cal",false).error,/invite-only/);
// Links work for people whose email was never added.
let liveStatus = 204, liveChecks = 0;
context.UrlFetchApp = { fetch(url) {
  assert.match(url, /^https:\/\/(live\.charlesmaus\.com\/(document|spreadsheet|presentation)|play\.charlesmaus\.com\/room|walkie-api\.charlesmaus\.com\/channel)\/[a-f0-9-]{36}$/);
  liveChecks++;
  return { getResponseCode: () => liveStatus };
} };
const live = crypto.randomUUID();
for (const target of ["document", "spreadsheet", "presentation", "games", "walkie"]) {
  const visitor = "link-" + target + "@example.com";
  const token = signIn(visitor,"login",false).token;
  const open = value => call({app:"login",token,action:"share-link",value:{target,live,...value}});
  liveStatus = 404;
  assert.match(open().error, /no longer available/);
  liveStatus = 500;
  assert.match(open().error, /Try again/);
  assert.ok(!autoAccount(visitor)[target + "Invited"]);
  assert.match(open({live:"nope"}).error, /invalid/);
  assert.match(open({target:"money"}).error, /invalid/);
  liveStatus = 204;
  assert.deepEqual(open(), {});
  const checks = liveChecks;
  assert.deepEqual(open(), {});
  assert.equal(liveChecks, checks);
  assert.ok(call({app:"login",token,action:"app-session",value:{target}}).token);
  admin("invites", {email:visitor,[target + "Invited"]:false});
  assert.match(open().error, /invite-only/);
}
// Games can post an invitation to the person's own Group Spaces, and nothing else.
const gamer = "games-user@example.com";
admin("invites", {email:gamer,gamesInvited:true,spacesInvited:true});
const gamerToken = signIn(gamer,"games",false).token;
const games = (action, value) => call({app:"games",token:gamerToken,action,value});
assert.equal(games("account").email, gamer);
const gameSpace = crypto.randomUUID();
assert.equal(call({app:"login",token:signIn(gamer,"login",false).token,action:"spaces-create",value:{id:gameSpace,title:"Game night"}}).title, "Game night");
assert.deepEqual(games("spaces-list").spaces, [{id:gameSpace,title:"Game night"}]);
const gameLink = "Come play with me: https://games.charlesmaus.com/?live=" + live;
assert.equal(games("spaces-message",{id:gameSpace,messageId:crypto.randomUUID(),body:gameLink}).messages[0].body, gameLink);
assert.match(games("spaces-remove-member",{id:gameSpace,email:"x@example.com"}).error, /Invalid Games/);
assert.match(games("list").error, /Invalid Games/);
admin("invites", {email:gamer,spacesInvited:false});
assert.match(games("spaces-list").error, /invite-only/);
admin("invites", {email:gamer,gamesInvited:false});
assert.match(games("account").error, /invite-only/);
// Walkie-talkie asks who may join a Group Space's channel. Members get the app from its link, and nobody else does.
const crewOwner = "walkie-owner@example.com", crewmate = "walkie-member@example.com", nonmember = "walkie-stranger@example.com";
for (const email of [crewOwner, crewmate, nonmember]) admin("invites", {email,spacesInvited:true,...(email !== crewmate && {walkieInvited:true})});
const walkieLogin = Object.fromEntries([crewOwner, crewmate, nonmember].map(email => [email, signIn(email,"login",false).token]));
const walkieToken = email => call({app:"login",token:walkieLogin[email],action:"app-session",value:{target:"walkie"}}).token;
const walkie = (email, action, value) => call({app:"walkie",token:walkieToken(email),action,value});
const crew = crypto.randomUUID();
call({app:"login",token:walkieLogin[crewOwner],action:"spaces-create",value:{id:crew,title:"Stage crew"}});
assert.deepEqual(walkie(crewOwner,"walkie-space",{id:crew}), {email:crewOwner,title:"Stage crew",owner:true});
assert.match(walkie(nonmember,"walkie-space",{id:crew}).error, /do not have access/);
assert.match(walkie(crewOwner,"walkie-space",{id:crypto.randomUUID()}).error, /unavailable/);
assert.match(walkie(crewOwner,"walkie-space").error, /unavailable/);
assert.match(walkie(crewOwner,"spaces-get",{id:crew}).error, /Invalid Walkie-talkie/);
assert.deepEqual(walkie(crewOwner,"spaces-list").spaces, [{id:crew,title:"Stage crew"}]);
const openCrew = email => call({app:"login",token:walkieLogin[email],action:"share-link",value:{target:"walkie",space:crew}});
assert.match(openCrew(crewmate).error, /do not have access/);
assert.equal(walkieToken(crewmate), undefined);
call({app:"login",token:walkieLogin[crewOwner],action:"spaces-invite",value:{id:crew,email:crewmate}});
call({app:"login",token:walkieLogin[crewmate],action:"spaces-respond",value:{id:crew,accept:true}});
assert.deepEqual(openCrew(crewmate), {});
assert.deepEqual(walkie(crewmate,"walkie-space",{id:crew}), {email:crewmate,title:"Stage crew",owner:false});
admin("invites", {email:crewmate,spacesInvited:false});
assert.match(walkie(crewmate,"walkie-space",{id:crew}).error, /invite-only/);
const linkInvite = cal("calendar-invite-add",{eventId:hostEvent.id,email:"link-owner@example.com"},calHost).invites.find(invite=>invite.email==="link-owner@example.com");
const openCalendarLink = (email, invite) => call({app:"cal",token:context.issueTicket_(email,"cal",state),action:"exchange",verifier,value:{invite}});
assert.match(openCalendarLink("link-guest@example.com", crypto.randomUUID()).error, /invite-only/);
const linkGuest = openCalendarLink("link-guest@example.com", linkInvite.id).token;
assert.ok(linkGuest);
const joined = cal("calendar-invite-accept",{id:linkInvite.id},linkGuest).event;
assert.equal(joined.id, hostEvent.id);
assert.notEqual(joined.invitationId, linkInvite.id);
assert.equal(cal("calendar-invite-accept",{id:linkInvite.id},linkGuest).event.invitationId, joined.invitationId);
assert.equal(cal("calendar-invite-list",{eventId:hostEvent.id},calHost).invites.filter(invite=>invite.email==="link-guest@example.com").length, 1);
assert.match(cal("calendar-invite-accept",{id:linkInvite.id},calHost).error, /unavailable/);
cal("calendar-invite-remove",{eventId:hostEvent.id,id:linkInvite.id},calHost);
assert.match(openCalendarLink("too-late@example.com", linkInvite.id).error, /invite-only/);
console.log("Passed: file and event invitations and links grant their app without overriding administrators.");
const presentationUser = "presentation-user@example.com";
const presentationHub = signIn(presentationUser, "login", false).token;
const presentationSession = () => call({app:"login",token:presentationHub,action:"app-session",value:{target:"presentation"}});
assert.match(presentationSession().error, /invite-only/);
assert.deepEqual(admin("invites",{email:presentationUser,presentationInvited:true}),{});
const handoff = () => call({app:"login", token:presentationHub, action:"app-session", value:{target:"presentation",challenge:state}});
const exchangePresentation = (token, proof=verifier) => call({app:"presentation", action:"exchange", token, verifier:proof, value:{share:true}});
const pass = handoff().ticket;
assert.ok(pass);
assert.match(exchangePresentation(pass, "f".repeat(64)).error,/sign-in/i);
const opened = exchangePresentation(pass);
assert.equal(opened.email,presentationUser);
assert.ok(opened.token && !opened.hubToken);
assert.equal(call({app:"presentation",action:"account",token:opened.token}).email,presentationUser);
const beforeBlock = handoff().ticket;
const presentationToken = presentationSession().token;
const checkPresentation = () => call({app:"presentation",token:presentationToken,action:"account"});
assert.equal(checkPresentation().email, presentationUser);
assert.deepEqual(admin("access",{email:presentationUser,banned:false,apps:["presentation"]}),{});
assert.match(checkPresentation().error,/temporarily restricted/);
assert.match(exchangePresentation(beforeBlock).error,/temporarily restricted/);
assert.deepEqual(admin("access",{email:presentationUser,banned:false,apps:[]}),{});
assert.equal(checkPresentation().email, presentationUser);
assert.deepEqual(admin("invites",{email:presentationUser,presentationInvited:false}),{});
assert.match(checkPresentation().error,/invite-only/);
assert.match(handoff().error,/invite-only/);
const temporaryEmail = "temporary-app-access@example.com";
admin("access",{email:temporaryEmail,banned:false,calInvited:true,apps:["cal"]});
assert.match(signIn(temporaryEmail,"cal",false).error,/temporarily restricted/);
admin("access",{email:temporaryEmail,banned:false,apps:[]});
assert.ok(signIn(temporaryEmail,"cal",false).token);
const visibilityEmail = "visibility-user@example.com";
const visibilityToken = signIn(visibilityEmail,"login",false).token;
admin("access",{email:visibilityEmail,banned:false,calInvited:true,apps:["cal","email"]});
const visibility = () => call({app:"login",token:visibilityToken,action:"theme-get"});
assert.equal(visibility().appAccess.cal,false);
assert.equal(visibility().appVisibility.cal,true);
assert.equal(visibility().appVisibility.email,false);
admin("pause",{apps:["cal"]});
assert.equal(visibility().appVisibility.cal,false);
admin("pause",{apps:[]});
const reviewerEmail = "invitation-reviewer@example.com";
const noteSender = "invitation-note-sender@example.com";
assert.deepEqual(admin("role", { email: noteSender, level: 2 }), {});
const noteToken = signIn(noteSender,"login",false).token;
const noteRequest = (app,note) => call({app:"login",token:noteToken,action:"invite-request-create",value:{app,note}});
assert.match(noteRequest("inventory","x".repeat(501)).error,/too long/);
assert.deepEqual(noteRequest("inventory","  I want to track my tools.  "),{status:"pending"});
assert.deepEqual(noteRequest("money",""),{status:"pending"});
assert.deepEqual(admin("role",{email:reviewerEmail,level:-1}),{});
const reviewerPortal = signIn(reviewerEmail,"login",false);
assert.equal(reviewerPortal.platformAdmin,true);
const review = (action,value) => call({app:"login",token:reviewerPortal.token,action:"platform-admin-"+action,value});
const reviewQueue = review("list");
assert.equal(reviewQueue.reviewer,true);
assert.equal(reviewQueue.accounts,undefined);
assert.equal(reviewQueue.invitationRequests.find(request=>request.email===noteSender && request.app==="inventory").note,"I want to track my tools.");
for (const action of ["audit","pause","access","invites","role","revoke","delete","maintenance","allow-recreation"]) {
  assert.match(review(action,{email:noteSender}).error,/only review/);
}
assert.deepEqual(review("invite-request",{email:noteSender,app:"inventory",decision:"approve"}),{});
assert.deepEqual(review("invite-request",{email:noteSender,app:"money",decision:"decline"}),{});
assert.ok(signIn(noteSender,"inventory",false).token);
assert.ok(admin("audit").entries.some(entry=>entry.actor===reviewerEmail && entry.action==="Approved invitation request"));
const oldRejection = call({app:"login",token:noteToken,action:"invite-request-list"}).requests.find(request=>request.app==="money");
assert.equal(oldRejection.previouslyRejected,true);
assert.deepEqual(noteRequest("money","New reason"),{status:"pending"});
const retryRequest = review("list").invitationRequests.find(request=>request.email===noteSender && request.app==="money");
assert.equal(retryRequest.previouslyRejected,true);
assert.equal(retryRequest.note,"New reason");

// Meeting notes
{
  const [leadEmail, memberEmail, lateEmail] = ["lead", "member", "late"].map(name => "meeting-" + name + "@example.com");
  const meetingUser = email => {
    inviteFixture(email);
    const token = signIn(email, "login", false).token;
    const open = () => call({ app: "login", token, action: "app-session", value: { target: "meetings" } });
    let session = open();
    return { token, refused: session.error, again: () => { session = open(); return session.error; },
      spaces: (action, value) => call({ app: "login", token, action: "spaces-" + action, value }),
      due: () => call({ app: "login", token, action: "meetings-due" }),
      meet: (action, value) => call({ app: "meetings", token: session.token, action: action === "account" ? action : "meetings-" + action, value }) };
  };
  assert.match(meetingUser(leadEmail).refused, /invite-only/);
  admin("invites", { email: leadEmail, meetingsInvited: true });
  const lead = meetingUser(leadEmail), member = meetingUser(memberEmail), late = meetingUser(lateEmail);
  const id = crypto.randomUUID(), now = context.planningDay_(), day = count => context.planningShift_(now, count);
  const details = { id, title: "Staff meeting", day: now, time: "14:00", people: "Sam, Kim", space: "" };
  assert.equal(lead.meet("account").email, leadEmail);
  assert.deepEqual([lead.meet("save", details).topics, lead.meet("save", details).members], [[], []]);
  for (const bad of [{ title: " " }, { day: "" }, { time: "25:00" }, { people: "x".repeat(601) }, { id: "x" }, { space: crypto.randomUUID() }]) {
    assert.match(lead.meet("save", { ...details, ...bad }).error, /./);
  }
  const put = (kind, item, more, user = lead) => user.meet("item-save", { id, kind, item, ...more });
  const [first, second, third] = ["Budget", "Trip", "Other"].map(title => ({ id: crypto.randomUUID(), title, minutes: 10 }));
  for (const topic of [first, second, third]) put("topics", topic, { add: true });
  put("topics", first, { add: true });
  const titles = result => result.topics.map(topic => topic.title);
  assert.deepEqual(titles(lead.meet("get", { id })), ["Budget", "Trip", "Other"]);
  assert.deepEqual(titles(lead.meet("item-move", { id, kind: "topics", itemId: third.id, before: first.id })), ["Other", "Budget", "Trip"]);
  assert.deepEqual(titles(lead.meet("item-move", { id, kind: "topics", itemId: third.id })), ["Budget", "Trip", "Other"]);
  assert.deepEqual(titles(lead.meet("item-delete", { id, kind: "topics", itemId: third.id })), ["Budget", "Trip"]);
  assert.match(put("topics", { ...third }).error, /deleted/);
  for (const [kind, item] of [["topics", { minutes: -1 }], ["topics", { title: "" }], ["topics", { notes: "x".repeat(4001) }], ["topics", { done: "yes" }], ["people", {}], ["constructor", {}]]) {
    assert.match(put(kind, { id: first.id, ...item }).error, /./);
  }
  // Both people's words are kept when they write in the same notes.
  const merge = context.meetingMerge_;
  assert.equal(merge("", "mine", "theirs"), "theirs\nmine");
  assert.equal(merge("a\nb\nc", "a\nb\nc\nmine", "theirs\na\nb\nc"), "theirs\na\nb\nc\nmine");
  assert.equal(merge("a\nb\nc", "A\nb\nc", "a\nb\nC"), "A\nb\nC");
  assert.equal(merge("a\nb", "a\nb\nmine", "a\nb\ntheirs"), "a\nb\ntheirs\nmine");
  assert.equal(merge("a", "a\nmine", "a\nmine\ntheirs"), "a\nmine\ntheirs");
  assert.equal(merge("a\nb", "a", "a\nb\nc"), "a\nc");
  assert.equal(merge("a", "x", "y"), "y\nx");
  assert.equal(put("topics", { id: first.id, notes: "Mine" }, { base: { notes: "" } }).topics[0].notes, "Mine");
  const [tent, vans] = [{ id: crypto.randomUUID(), title: "Borrow a tent", who: "Me", due: day(-1) }, { id: crypto.randomUUID(), title: "Book vans", who: "Sam", due: day(1) }];
  put("actions", tent, { add: true });
  put("actions", vans, { add: true });
  put("decisions", { id: crypto.randomUUID(), title: "Leave on Friday" }, { add: true });
  assert.deepEqual(lead.due().items.map(item => [item.title, item.meeting, item.overdue]), [["Borrow a tent", "Staff meeting", true]]);
  assert.match(call({ app: "login", token: lead.token, action: "meetings-list" }).error, /./);
  // Calendar gets the planned time, and keeps what was added there.
  assert.equal(lead.meet("get", { id }).calendar, "none");
  assert.equal(lead.meet("calendar", { id, length: 20 }).calendar, "added");
  const eventKey = context.calendarPrefix_(leadEmail) + id;
  const event = JSON.parse(records.get(eventKey));
  assert.deepEqual([event.title, event.start, event.end], ["Staff meeting", now + "T14:00", now + "T14:20"]);
  records.set(eventKey, JSON.stringify({ ...event, location: "Room 4" }));
  assert.equal(lead.meet("save", { ...details, time: "" }).calendar, "moved");
  assert.equal(lead.meet("calendar", { id, length: 20 }).calendar, "added");
  assert.deepEqual([JSON.parse(records.get(eventKey)).location, JSON.parse(records.get(eventKey)).allDay], ["Room 4", true]);
  assert.match(lead.meet("calendar", { id, length: 0 }).error, /how long/);

  // Sharing with a Group Space gives its members the app, and "Me" becomes the person's address.
  const spaceId = crypto.randomUUID();
  lead.spaces("create", { id: spaceId, title: "Trip team" });
  lead.spaces("invite", { id: spaceId, email: memberEmail });
  member.spaces("respond", { id: spaceId, accept: true });
  assert.match(member.again(), /invite-only/);
  const before = [...cloud.keys()].filter(key => key.endsWith(id));
  assert.equal(lead.meet("save", { ...details, space: spaceId }).actions[0].who, leadEmail);
  assert.notDeepEqual([...cloud.keys()].filter(key => key.endsWith(id)), before);
  assert.equal([...cloud.keys()].filter(key => key.endsWith(id)).length, 1);
  assert.equal(member.again(), undefined);
  assert.deepEqual(member.meet("get", { id }).members, [leadEmail, memberEmail]);
  assert.equal(put("topics", { id: first.id, notes: "Theirs" }, { base: { notes: "" } }, member).topics[0].notes, "Mine\nTheirs");
  assert.equal(put("actions", { id: vans.id, who: "me" }, {}, member).actions[1].who, memberEmail);
  assert.deepEqual(member.due().items.map(item => item.title), ["Book vans"]);
  assert.match(member.meet("delete", { id }).error, /Only the person/);
  assert.match(member.meet("save", { ...details, space: "" }).error, /Only the person/);
  assert.equal(member.meet("save", { ...details, title: "Trip meeting", space: spaceId }).owner, leadEmail);
  assert.deepEqual(member.meet("search", { query: "THEIRS" }).ids, [id]);
  assert.deepEqual(member.meet("search", { query: "nothing here" }).ids, []);
  admin("invites", { email: memberEmail, searchInvited: true });
  const found = context.spaceSearch_(context.PropertiesService.getScriptProperties(), memberEmail, { query: "friday" });
  assert.deepEqual([...found].map(item => [item.type, item.id, item.scope]), [["Meeting", id, "Trip team"]]);
  assert.deepEqual([...context.spaceSearch_(context.PropertiesService.getScriptProperties(), lateEmail, { query: "friday" })], []);
  // Someone who joins later gets the app too, but nobody outside the space can open a meeting.
  assert.match(late.again(), /invite-only/);
  admin("invites", { email: lateEmail, meetingsInvited: true });
  late.again();
  for (const [action, more] of [["get"], ["item-save", { kind: "topics", item: first, add: true }], ["calendar", { length: 5 }]]) {
    assert.match(late.meet(action, { id, ...more }).error, /unavailable/);
  }
  assert.deepEqual(late.meet("list").meetings, []);
  assert.match(late.meet("save", { ...details, id: crypto.randomUUID(), previous: id }).error, /unavailable/);
  const joiner = meetingUser("meeting-joiner@example.com");
  lead.spaces("invite", { id: spaceId, email: "meeting-joiner@example.com" });
  joiner.spaces("respond", { id: spaceId, accept: true });
  assert.equal(joiner.again(), undefined);

  // The next meeting takes the topics that weren't covered. To-dos stay where they were.
  put("topics", { id: first.id, done: true });
  const nextId = crypto.randomUUID();
  const follow = { ...details, id: nextId, day: day(7), space: spaceId, previous: id };
  const next = member.meet("save", follow);
  assert.deepEqual([titles(next), next.topics[0].notes, next.series, next.previous, next.owner], [["Trip"], "", id, id, memberEmail]);
  assert.deepEqual(member.meet("save", follow).topics, next.topics);
  const all = member.meet("list");
  assert.deepEqual(all.meetings.map(item => item.id).sort(), [id, nextId].sort());
  assert.deepEqual(all.open.map(item => [item.title, item.mine, item.series, item.space]), [["Borrow a tent", false, id, "Trip team"], ["Book vans", true, id, "Trip team"]]);
  put("actions", { id: vans.id, done: true }, {}, member);
  assert.deepEqual(member.due().items, []);
  // Leaving the space takes its meetings away.
  lead.spaces("remove-member", { id: spaceId, email: memberEmail });
  assert.match(member.meet("get", { id }).error, /unavailable/);
  assert.deepEqual(member.meet("list").meetings, []);
  assert.deepEqual(lead.meet("delete", { id: nextId }), {});
  assert.deepEqual(lead.meet("save", details).actions.map(item => item.who), ["Me", memberEmail]);

  // The limits, and an unreachable storage service.
  const prefix = context.meetingPrefix_(leadEmail);
  context.cloudStore_().setProperty(prefix + "filler", JSON.stringify({ title: "F", topics: [], decisions: [], actions: [], people: "x".repeat(299000) }));
  assert.match(put("topics", { id: second.id, notes: "x".repeat(3000) }, { base: { notes: "" } }).error, /no room left/);
  context.cloudStore_().deleteProperty(prefix + "filler");
  assert.equal(put("topics", { id: second.id, notes: "\n".repeat(4000) }, { base: { notes: "" } }).error, undefined);
  storageDown = true;
  assert.match(lead.due().error, /reached right now/);
  assert.match(put("topics", { id: second.id, title: "Trip" }).error, /reached right now/);
  assert.deepEqual([...context.spaceSearch_(context.PropertiesService.getScriptProperties(), leadEmail, { query: "friday" })], []);
  storageDown = false;
  context.platformDeletePrivateData_(context.PropertiesService.getScriptProperties(), leadEmail);
  assert.ok(![...cloud.keys()].some(key => key.startsWith(prefix)));
  console.log("Passed: Meeting notes agendas, merging, follow-ups, sharing, Calendar, Search, Today and limits.");
}

// Projects
{
  inviteFixture("board-owner@example.com");
  inviteFixture("board-member@example.com");
  const boardUser = email => {
    const token = signIn(email, "login", false).token;
    const session = call({ app: "login", token, action: "app-session", value: { target: "projects" } });
    return { token, session, error: session.error, spaces: (action, value) => call({ app: "login", token, action: "spaces-" + action, value }),
      projects: (action, value) => call({ app: "projects", token: session.token, action: "projects-" + action, value }) };
  };
  assert.match(boardUser("board-owner@example.com").error, /invite-only/);
  admin("invites", { email: "board-owner@example.com", projectsInvited: true });
  const boardOwner = boardUser("board-owner@example.com");
  const columns = ["To do", "Doing", "Done"].map(title => ({ id: crypto.randomUUID(), title }));
  const boardId = crypto.randomUUID();
  const newBoard = { id: boardId, title: "Garden", columns };
  let board = boardOwner.projects("board-save", newBoard);
  assert.equal(board.space, null);
  assert.equal(boardOwner.projects("board-save", newBoard).revision, board.revision);
  const cardAction = (action, value, user = boardOwner) => user.projects("card-" + action, { id: boardId, ...value });
  const newCard = title => ({ cardId: crypto.randomUUID(), title, details: "", column: columns[0].id });
  const [seeds, soil, water] = ["Buy seeds", "Order soil", "Water beds"].map(newCard);
  for (const card of [seeds, soil, water]) board = cardAction("save", card);
  const order = column => board.cards.filter(card => card.column === columns[column].id).map(card => card.title);
  assert.deepEqual(order(0), ["Buy seeds", "Order soil", "Water beds"]);
  board = cardAction("move", { cardId: water.cardId, column: columns[0].id, before: soil.cardId });
  assert.deepEqual(order(0), ["Buy seeds", "Water beds", "Order soil"]);
  board = cardAction("move", { cardId: soil.cardId, column: columns[0].id, before: seeds.cardId });
  assert.deepEqual(order(0), ["Order soil", "Buy seeds", "Water beds"]);
  board = cardAction("move", { cardId: seeds.cardId, column: columns[2].id });
  assert.deepEqual(order(2), ["Buy seeds"]);
  const savedSoil = board.cards.find(card => card.id === soil.cardId);
  const checked = { ...soil, revision: savedSoil.revision, details: "x".repeat(1000), due: "2020-01-01", checks: [{ title: "Measure", done: true }] };
  assert.equal(cardAction("save", checked).error, undefined);
  assert.match(cardAction("save", checked).error, /changed this card/);
  for (const bad of [{ title: "" }, { due: "soon" }, { assignee: "board-member@example.com" }, { column: crypto.randomUUID() }, { details: "x".repeat(2001) },
    { checks: Array(16).fill({ title: "a" }) }]) assert.ok(cardAction("save", { ...newCard("Bad"), ...bad }).error, JSON.stringify(bad));
  assert.deepEqual(boardOwner.projects("list").boards, [{ id: boardId, title: "Garden", space: null, total: 3, open: 2, late: 1 }]);
  assert.match(boardOwner.projects("board-save", { ...newBoard, revision: board.revision, columns: columns.slice(1) }).error, /cards in To do/);
  assert.match(boardUser("board-member@example.com").error, /invite-only/);
  const boardSpace = crypto.randomUUID();
  boardOwner.spaces("create", { id: boardSpace, title: "Gardeners" });
  boardOwner.spaces("invite", { id: boardSpace, email: "board-member@example.com" });
  const joining = boardUser("board-member@example.com");
  board = boardOwner.projects("board-save", { ...newBoard, revision: board.revision, space: boardSpace });
  assert.equal(board.space.title, "Gardeners");
  assert.match(boardUser("board-member@example.com").error, /invite-only/);
  joining.spaces("respond", { id: boardSpace, accept: true });
  const boardMember = boardUser("board-member@example.com");
  assert.equal(boardMember.error, undefined);
  assert.equal(boardMember.projects("get", { id: boardId }).manage, false);
  assert.match(boardMember.projects("board-delete", { id: boardId }).error, /creator/);
  assert.match(boardMember.projects("board-save", { ...newBoard, revision: board.revision, space: boardSpace }).error, /creator/);
  const shared = { ...newCard("Build trellis"), assignee: "board-member@example.com" };
  assert.equal(cardAction("save", shared, boardMember).cards.length, 4);
  assert.equal(boardMember.spaces("list").cards[0].title, "Build trellis");
  assert.deepEqual(boardMember.spaces("get", { id: boardSpace }).projects, [{ id: boardId, title: "Garden" }]);
  assert.deepEqual(boardMember.spaces("search", { query: "trellis" }).items.map(item => [item.type, item.projectId]), [["Card", boardId]]);
  assert.equal(boardMember.spaces("search", { query: "trellis", scope: "personal" }).items.length, 0);
  assert.equal(boardMember.spaces("search", { query: "buy seeds", status: "completed" }).items.length, 1);
  boardOwner.spaces("remove-member", { id: boardSpace, email: "board-member@example.com" });
  assert.match(boardMember.projects("get", { id: boardId }).error, /unavailable/);
  assert.match(cardAction("delete", { cardId: shared.cardId }, boardMember).error, /unavailable/);
  assert.deepEqual(boardMember.projects("list").boards, []);
  assert.deepEqual(boardMember.spaces("search", { query: "trellis" }).items, []);
  assert.equal(boardOwner.projects("get", { id: boardId }).cards.find(card => card.id === shared.cardId).assignee, "");
  // Reading again uses the cached cards, and a change made by anyone is seen at once.
  const calls = storageCalls.length;
  assert.equal(boardOwner.projects("get", { id: boardId }).cards.length, 4);
  assert.equal(storageCalls.length, calls);
  // Without the storage service, Projects explains itself, and Today, Search and Group Spaces still work.
  cache.clear();
  storageDown = true;
  assert.match(boardOwner.projects("get", { id: boardId }).error, /can’t be reached/);
  assert.match(cardAction("save", newCard("Lost")).error, /can’t be reached/);
  assert.match(boardOwner.projects("board-delete", { id: boardId }).error, /can’t be reached/);
  assert.deepEqual(boardOwner.spaces("list").cards, []);
  assert.deepEqual(boardOwner.spaces("search", { query: "trellis" }).items, []);
  assert.equal(boardOwner.spaces("get", { id: boardSpace }).projects.length, 1);
  storageDown = false;
  assert.equal(boardOwner.projects("get", { id: boardId }).cards.length, 4);
  let full;
  for (let count = 0; count < 60 && !full; count++) full = cardAction("save", { ...newCard("Long"), details: "x".repeat(2000) }).error;
  assert.match(full, /is full/);
  assert.equal(cardAction("move", { cardId: water.cardId, column: columns[1].id }).error, undefined);
  const trimmed = boardOwner.projects("get", { id: boardId }).cards.find(card => card.details?.length === 2000);
  assert.equal(cardAction("save", { ...trimmed, id: boardId, cardId: trimmed.id, details: "Short" }).error, undefined);
  assert.equal(cardAction("delete", { cardId: trimmed.id }).cards.some(card => card.id === trimmed.id), false);
  // Accented letters take two bytes each.
  records.set("test.filler", "é".repeat(200000));
  assert.match(boardOwner.projects("board-save", { id: crypto.randomUUID(), title: "Too much", columns }).error, /almost out of space/);
  records.delete("test.filler");
  assert.match(call({ app: "projects", token: boardOwner.session.token, action: "planning-list" }).error, /Invalid Projects/);
  const privateBoard = { id: crypto.randomUUID(), title: "Private", columns: columns.slice(0, 2) };
  assert.deepEqual(boardOwner.projects("board-delete", { id: boardId }), {});
  assert.equal(records.has("project." + boardId), false);
  assert.equal([...cloud.keys()].some(key => key.startsWith("projects.")), false);
  assert.equal(boardOwner.projects("board-save", privateBoard).error, undefined);
  assert.equal(cardAction("save", { ...newCard("Private card"), id: privateBoard.id }).cards.length, 1);
  admin("delete", { email: "board-owner@example.com", confirm: "board-owner@example.com" });
  assert.equal([...records.keys(), ...cloud.keys()].some(key => /^projects?\./.test(key)), false);
  console.log("Passed: private and shared projects, card order, automatic access, search, limits and removal.");
}

// Layout manager
assert.deepEqual(call({app:"cal",action:"layout-get"}).layout,{});
assert.match(call({app:"login",token:noteToken,action:"platform-admin-layout"}).error,/Only Level 4 and layout/);
assert.match(call({app:"login",token:noteToken,action:"platform-admin-layout-save",value:{layout:{}}}).error,/Only Level 4/);
assert.match(review("layout-save",{layout:{}}).error,/only review/);
const design = { menu: { order: ["money","today"], hidden: ["cal","add"], names: { money: " Budget " }, position: "top", mark: "Q" },
  look: { light: { accent: "#335577" }, dark: {}, corners: "round" },
  apps: { login: { hidden: ["week"], order: { right: ["search","files"] } }, money: { look: { font: "serif" } }, cal: { look: {} } } };
const savedDesign = admin("layout-save",{layout:design});
assert.equal(savedDesign.error,undefined);
assert.equal(savedDesign.layout.menu.names.money,"Budget");
assert.equal(savedDesign.layout.look.dark,undefined);
assert.equal(savedDesign.layout.apps.cal,undefined);
assert.deepEqual(call({app:"cal",action:"layout-get"}).layout,savedDesign.layout);
assert.deepEqual(visibility().layout,savedDesign.layout);
for (const bad of [null,[],{css:"x"},{look:{light:{accent:"red;}"}}},{look:{font:"Comic"}},{menu:{hidden:["today"]}},{menu:{order:["cal","cal"]}},
  {menu:{names:{cal:""}}},{menu:{brand:"x".repeat(31)}},{apps:{files:{}}},{apps:{login:{order:{"<b>":[]}}}},{apps:{login:{hidden:["a b"]}}},
  JSON.parse('{"__proto__":{"look":{}}}')]) {
  assert.ok(admin("layout-save",{layout:bad}).error,JSON.stringify(bad));
}
const colors = {accent:"#112233",page:"#112233",surface:"#112233",ink:"#112233"};
const everyApp = {look:{light:colors,dark:colors,font:"rounded",headings:"rounded",size:"normal",corners:"normal",shadow:"normal",width:"narrow"}};
const fullDesign = {menu:{names:Object.fromEntries(["cal","checklist","messaging","walkie","schedule","kiosk","forms","drop","boxoffice","email","motivation","sites","signs","inventory","checkout","letters","shop","cars","focus","countdowns", "guestbook", "memories","home","recipes","money","planning","meetings","school","flashcards","projects","albums","resume","games", "songs", "scoreboard", "serving", "booth","document","spreadsheet","presentation","pdf","convert","scanner","compare","photo","palettes","video","audio","podcast","beats","diagrams","citations"].map(id=>[id,"x".repeat(30)]))},
  look:everyApp.look,apps:Object.fromEntries(["login","cal","checklist","messaging","walkie","schedule","kiosk","forms","drop","boxoffice","email","motivation","sites","signs","inventory","checkout","letters","shop","cars","focus","countdowns", "guestbook", "memories","home","recipes","money","planning","meetings","school","flashcards","projects","albums","resume","games", "songs", "scoreboard", "serving", "booth","document","spreadsheet","presentation","pdf","convert","scanner","compare","photo","palettes","video","audio","podcast","beats","diagrams","citations"].map(id=>[id,everyApp]))};
fullDesign.menu.brand = '"A": "light":';
assert.deepEqual(admin("layout-save",{layout:fullDesign}).layout,fullDesign);
// Only a design too long for one property is stored with short setting names.
assert.ok(records.get("platform.layout").length<=8800&&!records.get("platform.layout").includes('"accent":'));
// There is room for 10 more apps with a long id, name and look each. Every app that is added uses some of it.
{
  const many = JSON.parse(JSON.stringify(fullDesign));
  const every = { light: { accent: "#a1b2c3", page: "#fedcba", surface: "#cccccc", ink: "#dddddd" }, dark: { accent: "#eeeeee", page: "#ffffff", surface: "#012345", ink: "#6789ab" },
    font: "mono", headings: "system", size: "larger", corners: "square", shadow: "strong", width: "full" };
  for (let index = 0; index < 10; index++) { many.menu.names["longname" + index] = "x".repeat(30); many.apps["longname" + index] = { look: every }; }
  const packed = context.layoutPack_(many);
  assert.ok(packed.length <= 8800);
  assert.deepEqual(JSON.parse(JSON.stringify(context.layoutUnpack_(packed))), many);
  // Every setting comes back by itself, and an app can have a setting with the name of a color.
  for (const look of [{ dark: { ink: "#cdefcd" } }, { light: { page: "#c0ffee" }, width: "narrow" }, { headings: "mono" }]) {
    const one = { ...many, look, apps: { ...many.apps, login: { look, order: { page: ["ink"] }, options: { size: "small" }, notice: "\"A\": C112233" } } };
    assert.deepEqual(JSON.parse(JSON.stringify(context.layoutUnpack_(context.layoutPack_(one)))), one);
  }
}
// Designs stored the earlier way still open.
assert.deepEqual(JSON.parse(JSON.stringify(context.layoutUnpack_('{"look":{"A":{"C":"#112233"},"B":{"F":"#445566"},"G":"rounded"},"apps":{"cal":{"look":{"K":"none"}},"money":{"notice":"Hi"}}}'))),
  {look:{light:{accent:"#112233"},dark:{ink:"#445566"},font:"rounded"},apps:{cal:{look:{shadow:"none"}},money:{notice:"Hi"}}});
const roomy = {...fullDesign,menu:{...fullDesign.menu,names:{...fullDesign.menu.names}},apps:Object.fromEntries(Object.entries(fullDesign.apps).map(([id,app])=>[id,{...app,notice:"x".repeat(200)}]))};
assert.match(admin("layout-save",{layout:roomy}).error,/too many separate settings/);
assert.deepEqual(admin("layout-undo").layout,savedDesign.layout);
// Phones have their own design, and each one can be as long as a single design used to be.
assert.deepEqual(admin("layout-save",{layout:{...fullDesign,phone:fullDesign}}).layout.phone,admin("layout").layout.phone);
assert.deepEqual(admin("layout-save",{layout:{menu:{mark:"A"},phone:{}}}).layout,{menu:{mark:"A"},phone:{}});
assert.deepEqual(call({app:"cal",action:"layout-get"}).layout,{menu:{mark:"A"},phone:{}});
assert.deepEqual(admin("layout-save",{layout:{menu:{mark:"A"},phone:{menu:{mark:"B"}}}}).layout.phone,{menu:{mark:"B"}});
assert.deepEqual(admin("layout-undo").layout,{menu:{mark:"A"},phone:{}});
const more = {menu:{more:["money","today"],names:{more:"Other apps"}}};
assert.deepEqual(admin("layout-save",{layout:more}).layout,more);
for (const bad of [["add"],["files"],["money","money"],"money"]) assert.ok(admin("layout-save",{layout:{menu:{more:bad}}}).error,JSON.stringify(bad));
// An empty Suite list is kept, because without one the apps use the original Suite.
for (const suite of [["document","money"],[]]) assert.deepEqual(admin("layout-save",{layout:{menu:{suite,names:{suite:"Office"}}}}).layout,{menu:{suite,names:{suite:"Office"}}});
for (const bad of [["add"],["files"],["money","money"],"money"]) assert.ok(admin("layout-save",{layout:{menu:{suite:bad}}}).error,JSON.stringify(bad));
const ownSections = {menu:{order:["s1","money","today","more","cal"],sections:[{id:"s1",name:"School",items:["money"]},{id:"more",name:"More",items:[]}]}};
assert.deepEqual(admin("layout-save",{layout:ownSections}).layout,ownSections);
assert.deepEqual(admin("layout-save",{layout:{menu:{sections:[]}}}).layout,{menu:{sections:[]}});
const section = {id:"s1",name:"School",items:["money"]};
for (const bad of [{},[null],[{...section,id:"cal"}],[{...section,name:" "}],[{...section,name:"x".repeat(31)}],[{...section,items:["add"]}],[{id:"s1",name:"A"}],
  [section,{...section,items:[]}],[section,{...section,id:"s2"}],Array.from({length:13},(_,index)=>({id:"s"+index,name:"A",items:[]}))]) {
  assert.ok(admin("layout-save",{layout:{menu:{sections:bad}}}).error,JSON.stringify(bad));
}
for (const phone of [null,[],{css:"x"},{phone:{}}]) assert.ok(admin("layout-save",{layout:{phone}}).error,JSON.stringify(phone));
assert.deepEqual(admin("layout-save",{layout:{}}),{layout:{},canUndo:true});
assert.ok(admin("audit").entries.some(entry=>entry.action==="Published a new design"));
const designerEmail = "designer@example.com";
const designerCall = (token,action,value) => call({app:"login",token,action:"platform-admin-"+action,value});
assert.match(call({app:"login",token:noteToken,action:"platform-admin-role",value:{email:designerEmail,level:-2}}).error,/Level 4/);
assert.match(admin("role",{email:designerEmail,level:-5}).error,/valid administrator role/);
assert.deepEqual(admin("role",{email:designerEmail,level:-2}),{});
const designer = signIn(designerEmail,"login",false);
assert.equal(designer.platformAdmin,true);
assert.deepEqual(designerCall(designer.token,"list"),{layoutManager:true});
assert.deepEqual(designerCall(designer.token,"layout-save",{layout:{menu:{position:"top"}}}).layout,{menu:{position:"top"}});
assert.deepEqual(designerCall(designer.token,"layout").layout,{menu:{position:"top"}});
assert.deepEqual(designerCall(designer.token,"layout-undo").layout,{});
for (const action of ["audit","audit-exports","pause","access","invites","invite-request","role","revoke","delete","maintenance","allow-recreation","clear-rejections","clear-all-rejections"]) {
  assert.match(designerCall(designer.token,action,{email:noteSender,app:"money",decision:"approve",level:0}).error,/only use Layout manager/);
}
assert.match(designerCall(designer.token,"audit-export",{}).error,/Level 4/);
assert.deepEqual(admin("role",{email:designerEmail,level:0}),{});
assert.match(designerCall(designer.token,"layout-save",{layout:{}}).error,/Administrator access/);
const mixEmail = "mix@example.com";
for (const mix of [undefined,[],[-1],[-1,-1],[-1,2],[-1,-2,-3]]) assert.match(admin("role",{email:mixEmail,level:-3,mix}).error,/two or more/);
assert.match(call({app:"login",token:noteToken,action:"platform-admin-role",value:{email:mixEmail,level:-3,mix:[-1,-2]}}).error,/Level 4/);
assert.deepEqual(admin("role",{email:mixEmail,level:-3,mix:[-2,-1]}),{});
assert.deepEqual(admin("list").accounts.find(account=>account.email===mixEmail).mix,[-1,-2]);
const mixed = signIn(mixEmail,"login",false).token;
const mixList = designerCall(mixed,"list");
assert.deepEqual(Object.keys(mixList).sort(),["invitationRequests","layoutManager","reviewer"]);
assert.ok(mixList.invitationRequests.some(request=>request.email===noteSender && request.app==="money"));
assert.deepEqual(designerCall(mixed,"invite-request",{email:noteSender,app:"money",decision:"decline"}),{});
assert.deepEqual(designerCall(mixed,"layout-save",{layout:{menu:{position:"right"}}}).layout,{menu:{position:"right"}});
assert.deepEqual(designerCall(mixed,"layout-undo").layout,{});
for (const action of ["audit","audit-exports","pause","access","invites","role","revoke","delete","maintenance","allow-recreation","clear-rejections","clear-all-rejections"]) {
  assert.match(designerCall(mixed,action,{email:noteSender,app:"money",level:0}).error,/can’t do this/);
}
assert.deepEqual(admin("role",{email:mixEmail,level:-1}),{});
assert.match(designerCall(mixed,"layout").error,/only review/);
assert.equal(admin("list").accounts.find(account=>account.email===mixEmail).mix,undefined);
console.log("Passed: layout publishing by the owner and layout managers only, validation, undo and signed-out reading.");
// App administrators change only the apps picked for them.
const appAdminEmail = "app-admin@example.com";
for (const adminApps of [undefined,[],["nope"],["money","files"]]) assert.match(admin("role",{email:appAdminEmail,level:-4,adminApps}).error,/at least one app/);
assert.match(call({app:"login",token:noteToken,action:"platform-admin-role",value:{email:appAdminEmail,level:-4,adminApps:["money"]}}).error,/Level 4/);
assert.deepEqual(admin("role",{email:appAdminEmail,level:-4,adminApps:["money","cal"]}),{});
assert.deepEqual(admin("list").accounts.find(account=>account.email===appAdminEmail).adminApps,["cal","money"]);
const appAdmin = signIn(appAdminEmail,"login",false).token;
assert.deepEqual(designerCall(appAdmin,"list"),{adminApps:["cal","money"]});
const shared = admin("layout-save",{layout:{menu:{names:{email:"Mail"}},look:{corners:"round"}}}).layout;
const calSettings = {name:"Planner",page:{heading:" Our calendar ",notice:"Closed Friday",options:{view:"week",length:"30"},look:{font:"serif"}}};
const appSaved = designerCall(appAdmin,"app-settings-save",{app:"cal",computer:calSettings,phone:calSettings}).layout;
assert.deepEqual(appSaved,{menu:{names:{email:"Mail",cal:"Planner"}},look:shared.look,
  apps:{cal:{heading:"Our calendar",notice:"Closed Friday",options:{view:"week",length:"30"},look:{font:"serif"}}}});
assert.deepEqual(call({app:"cal",action:"layout-get"}).layout,appSaved);
const phoneOnly = designerCall(appAdmin,"app-settings-save",{app:"money",computer:{},phone:{page:{notice:"Phone"}}}).layout;
assert.equal(phoneOnly.apps.money,undefined);
assert.deepEqual(phoneOnly.phone.apps,{...appSaved.apps,money:{notice:"Phone"}});
assert.deepEqual(designerCall(appAdmin,"app-settings",{app:"money"}).layout,phoneOnly);
for (const app of ["checklist","login",undefined]) for (const action of ["app-settings","app-settings-save"]) {
  assert.match(designerCall(appAdmin,action,{app,computer:{},phone:{}}).error,/Only Level 4 and this app’s administrators/);
}
for (const page of [{css:"x"},{heading:"x".repeat(61)},{notice:""},{options:{view:"<b>"}},{options:{"a b":"x"}},{options:[1]}]) {
  assert.ok(designerCall(appAdmin,"app-settings-save",{app:"cal",computer:{page},phone:{}}).error,JSON.stringify(page));
}
for (const action of ["layout","layout-save","layout-undo","audit","pause","access","invites","invite-request","role","revoke","delete","maintenance","clear-rejections"]) {
  assert.match(designerCall(appAdmin,action,{app:"cal",email:noteSender,layout:{}}).error,/only use App manager/);
}
assert.match(call({app:"login",token:noteToken,action:"platform-admin-app-settings",value:{app:"cal"}}).error,/Only Level 4 and this app’s administrators/);
assert.match(review("app-settings",{app:"cal"}).error,/only review/);
assert.match(admin("app-settings",{app:"files"}).error,/valid app/);
assert.ok(admin("audit").entries.some(entry=>entry.actor===appAdminEmail && entry.action==="Changed app settings" && entry.details.app==="money"));
assert.deepEqual(admin("layout-undo").layout,appSaved);
assert.match(admin("role",{email:appAdminEmail,level:-3,mix:[-1,-4]}).error,/at least one app/);
assert.deepEqual(admin("role",{email:appAdminEmail,level:-3,mix:[-1,-4],adminApps:["money"]}),{});
assert.deepEqual(Object.keys(designerCall(appAdmin,"list")).sort(),["adminApps","invitationRequests","reviewer"]);
assert.match(designerCall(appAdmin,"app-settings",{app:"cal"}).error,/Only Level 4 and this app’s administrators/);
assert.equal(designerCall(appAdmin,"app-settings",{app:"money"}).error,undefined);
assert.deepEqual(admin("role",{email:appAdminEmail,level:1}),{});
assert.equal(admin("list").accounts.find(account=>account.email===appAdminEmail).adminApps,undefined);
admin("layout-save",{layout:{}});
console.log("Passed: App manager settings for one app, and app administrators limited to their apps.");
// Announcements: banners for everyone until turned off, popups until each person acknowledges them.
const announcedEmail = "announced@example.com";
const announcedLogin = signIn(announcedEmail,"login").token;
const announcedCal = signIn(announcedEmail,"cal").token;
const popupsFor = (token,app) => call({app,token,action:"theme-get"}).popups.map(({text})=>text);
const announcement = (kind,text) => admin("announcement-send",{kind,text});
assert.deepEqual(admin("list").announcements,[]);
assert.deepEqual(call({app:"cal",action:"layout-get"}).banners,[]);
for (const bad of [{kind:"email",text:"Hi"},{text:"Hi"},{kind:"popup"},{kind:"popup",text:"  "},{kind:"popup",text:"x".repeat(1001)}]) {
  assert.ok(admin("announcement-send",bad).error,JSON.stringify(bad));
}
assert.deepEqual(announcement("banner"," Closed Friday\r\nBack Monday "),{});
assert.deepEqual(announcement("popup","New calendar"),{});
const [bannerSent,popupSent] = admin("list").announcements;
assert.deepEqual(call({app:"cal",action:"layout-get"}).banners,[{id:bannerSent.id,text:"Closed Friday\nBack Monday"}]);
assert.equal(call({app:"cal",action:"layout-get"}).popups,undefined);
assert.deepEqual(call({app:"cal",token:announcedCal,action:"theme-get"}).banners.map(({id})=>id),[bannerSent.id]);
assert.deepEqual(popupsFor(announcedCal,"cal"),["New calendar"]);
assert.match(call({app:"cal",action:"announcement-seen",value:{ids:[popupSent.id]}}).error,/Sign in/);
for (const ids of [undefined,"x",Array(6).fill("x")]) assert.ok(call({app:"cal",token:announcedCal,action:"announcement-seen",value:{ids}}).error);
assert.deepEqual(call({app:"cal",token:announcedCal,action:"announcement-seen",value:{ids:[popupSent.id,"made-up"]}}),{});
// Acknowledged in one app covers the others and new sign-ins, but nobody else.
assert.deepEqual(popupsFor(announcedLogin,"login"),[]);
assert.deepEqual(popupsFor(signIn(announcedEmail,"login").token,"login"),[]);
assert.deepEqual(popupsFor(visibilityToken,"login"),["New calendar"]);
const edit = value => admin("announcement-edit",value);
assert.deepEqual(edit({id:popupSent.id,kind:"popup",text:" Newer calendar "}),{});
assert.deepEqual([popupsFor(announcedCal,"cal"),popupsFor(visibilityToken,"login")],[[],["Newer calendar"]]);
assert.deepEqual(edit({id:bannerSent.id,kind:"banner",text:"Closed Monday"}),{});
assert.deepEqual(call({app:"cal",action:"layout-get"}).banners,[{id:bannerSent.id,text:"Closed Monday"}]);
for (const bad of [{id:"x",kind:"popup",text:"Hi"},{id:bannerSent.id,kind:"x",text:"Hi"},{id:bannerSent.id,kind:"banner",text:""}]) assert.ok(edit(bad).error);
announcement("popup","Second");
assert.deepEqual(popupsFor(announcedCal,"cal"),["Second"]);
for (const token of [announcedLogin,noteToken]) for (const action of ["announcement-send","announcement-edit","announcement-off"]) {
  assert.ok(call({app:"login",token,action:"platform-admin-"+action,value:{kind:"banner",text:"Hi",id:bannerSent.id}}).error);
}
assert.match(call({app:"login",token:noteToken,action:"platform-admin-announcement-send",value:{kind:"banner",text:"Hi"}}).error,/Level 4/);
assert.match(review("announcement-send",{kind:"banner",text:"Hi"}).error,/only review/);
assert.equal(call({app:"login",token:noteToken,action:"platform-admin-list"}).announcements,undefined);
announcement("banner","4"); announcement("banner","5");
assert.match(announcement("banner","6").error,/Turn one off first/);
assert.deepEqual(admin("announcement-off",{id:bannerSent.id}),{});
assert.match(admin("announcement-off",{id:bannerSent.id}).error,/already off/);
for (const {id} of admin("list").announcements) admin("announcement-off",{id});
assert.deepEqual(call({app:"cal",action:"layout-get"}).banners,[]);
assert.deepEqual(popupsFor(visibilityToken,"login"),[]);
for (let count = 0; count < 5; count++) assert.deepEqual(announcement("popup","\u6f22".repeat(500)),{});
assert.ok(Buffer.byteLength(records.get("platform.announcements")) < 9000);
assert.match(edit({id:admin("list").announcements[0].id,kind:"popup",text:"\u6f22".repeat(1000)}).error,/too long together/);
for (const {id} of admin("list").announcements) admin("announcement-off",{id});
// Pictures: popups only, up to 4 MB, kept in pieces in the storage service and removed with the announcement.
const pictureKeys = () => [...cloud.keys()].filter(key => key.startsWith("announcements.picture."));
const gifData = size => Buffer.concat([Buffer.from("GIF89a"),Buffer.alloc(size - 6,7)]).toString("base64");
const gif = {data:gifData(4000000),alt:" A cat ",width:320,height:200};
const withPicture = (kind,picture) => admin("announcement-send",{kind,text:"See [this](https://example.com)",picture});
for (const bad of [{...gif,data:gifData(4000003)},{...gif,data:"PHNjcmlwdD4="},{...gif,data:gif.data.slice(0,-1)},{...gif,data:"R0lGOD!!"},{...gif,width:0},{...gif,height:"9"},{...gif,alt:"x".repeat(151)}]) {
  assert.ok(withPicture("popup",bad).error);
}
assert.deepEqual([admin("list").announcements,pictureKeys()],[[],[]]);
assert.deepEqual(withPicture("banner",gif),{});
assert.deepEqual([admin("list").announcements[0].picture,pictureKeys()],[undefined,[]]);
assert.deepEqual(withPicture("popup",gif),{});
const pictured = admin("list").announcements[1];
assert.deepEqual({...pictured.picture,id:""},{id:"",alt:"A cat",width:320,height:200});
assert.equal(pictureKeys().length,6);
assert.equal(pictureKeys().sort().map(key => cloud.get(key)).join(""),gif.data);
assert.deepEqual(call({app:"login",token:visibilityToken,action:"theme-get"}).popups,[{id:pictured.id,text:pictured.text,picture:pictured.picture}]);
assert.deepEqual(edit({id:pictured.id,kind:"popup",text:"New words",picture:{alt:"Two cats"}}),{});
assert.deepEqual(admin("list").announcements[1].picture,{...pictured.picture,alt:"Two cats"});
assert.deepEqual(edit({id:pictured.id,kind:"popup",text:"New picture",picture:{...gif,data:gifData(9)}}),{});
assert.equal(pictureKeys().length,1);
assert.notEqual(admin("list").announcements[1].picture.id,pictured.picture.id);
assert.deepEqual(edit({id:pictured.id,kind:"banner",text:"Now a banner",picture:{alt:""}}),{});
assert.deepEqual([admin("list").announcements[1].picture,pictureKeys()],[undefined,[]]);
withPicture("popup",{...gif,data:gifData(9)});
for (const {id} of admin("list").announcements) admin("announcement-off",{id});
assert.deepEqual(pictureKeys(),[]);
assert.match(call({app:"login",token:platformOwner,action:"platform-admin-pause",value:{apps:[],x:"\"platform-admin-announcement-" + "x".repeat(5000)}}).error,/Invalid request/);
const seenKeys = () => [...records.keys()].filter(key => key.startsWith("platform.announcements-seen."));
assert.equal(seenKeys().length,1);
admin("delete",{email:announcedEmail,confirm:announcedEmail});
assert.equal(seenKeys().length,0);
assert.ok(admin("audit").entries.some(entry=>entry.action==="Turned off an announcement"));
console.log("Passed: announcements, banners until turned off, and popups until acknowledged on any app.");
// Suggestions: sent from any app by anyone signed in, and sorted in Administration.
{
  const before = new Map(records);
  const sender = "suggester@example.com";
  const token = signIn(sender, "cal").token;
  const homeToken = signIn("uninvited@example.com", "login", false).token;
  const send = (value, app = "cal", as = token, phone) => call({ app, token: as, action: "suggestion-send", value, phone });
  const idea = { kind: "idea", app: "cal", text: " Show moons\r\non dates " };
  assert.match(send(idea, "cal", null).error, /Sign in/);
  for (const bad of [undefined, {}, { ...idea, kind: "x" }, { ...idea, app: "x" }, { ...idea, text: " " }, { ...idea, text: "x".repeat(501) }]) {
    assert.ok(send(bad).error, JSON.stringify(bad));
  }
  assert.deepEqual(send(idea), {});
  assert.deepEqual(send({ kind: "problem", app: "other", text: "It broke" }, "login", homeToken, true), {});
  const listed = () => admin("list").suggestions;
  const first = listed().find(item => item.email === sender), second = listed().find(item => item !== first && item.email !== sender);
  assert.equal(listed().length, 2);
  assert.deepEqual([first.text, first.status, first.phone, second.kind, second.app, second.phone], ["Show moons\non dates", "new", undefined, "problem", "other", true]);
  assert.deepEqual(admin("suggestion-status", { id: first.id, status: "planned" }), {});
  assert.equal(listed().find(({ id }) => id === first.id).status, "planned");
  assert.ok(admin("suggestion-status", { id: first.id, status: "x" }).error);
  for (const id of [undefined, "x"]) assert.match(admin("suggestion-status", { id, status: "done" }).error, /already been deleted/);
  assert.deepEqual(admin("suggestion-delete", { id: second.id }), {});
  assert.deepEqual(listed().map(({ id }) => id), [first.id]);
  for (let count = 0; count < 10; count++) assert.deepEqual(send(idea), {});
  assert.match(send(idea).error, /waiting to be read/);
  // A full box makes room by dropping the oldest finished one, and never one that's still open.
  for (let count = listed().length; count < 100; count++) context.suggestionSend_("person" + count + "@example.com", idea);
  assert.match(send(idea, "login", homeToken).error, /full/);
  admin("suggestion-status", { id: first.id, status: "done" });
  assert.deepEqual(send(idea, "login", homeToken), {});
  assert.equal(listed().length, 100);
  assert.ok(!listed().some(({ id }) => id === first.id));
  admin("delete", { email: sender, confirm: sender });
  assert.ok(!listed().some(({ email }) => email === sender));
  records.clear();
  for (const [key, value] of before) records.set(key, value);
}
console.log("Passed: suggestions from any app, sorting, limits and deletion.");
// What each level can do, as Quin set it on 2026-12-24. Columns: Levels 1 to 4, Invitation reviewer,
// Layout manager, App administrator (for Money only).
{
  const before = new Map(records);
  const target = "matrix-user@example.com", helper = "matrix-helper@example.com", senior = "matrix-senior@example.com";
  const roles = [{ level: 1 }, { level: 2 }, { level: 3 }, { level: 4 }, { level: -1 }, { level: -2 }, { level: -4, adminApps: ["money"] }];
  const ok = result => !result.error;
  const access = value => ({ email: target, banned: false, apps: [], ...value });
  const live = kind => admin("list").announcements.find(item => item.kind === kind).id;
  const request = status => records.set(context.platformRequestKey_(target, "money"), JSON.stringify({ email: target, app: "money", note: "", at: new Date().toISOString(), status, previouslyRejected: status === "declined" }));
  const role = (email, value) => assert.deepEqual(admin("role", { email, ...value }), {});
  const suggest = () => { if (!admin("list").suggestions.length) context.suggestionSend_(target, { kind: "idea", app: "cal", text: "Hi" }); };
  const permissions = [
    ["see accounts", "YYYYNNN", as => Boolean(as("list").accounts)],
    ["restrict apps", "YYYYNNN", as => ok(as("access", access({ apps: ["cal"] })))],
    ["revoke sessions", "YYYYNNN", as => ok(as("revoke", { email: target }))],
    ["sign out a layout manager", "NYYYNNN", as => ok(as("revoke", { email: helper }))],
    ["restrict a layout manager", "NYYYNNN", as => ok(as("access", { email: helper, banned: false, apps: [] }))],
    ["ban", "NNNYNNN", as => ok(as("access", access({ banned: true })))],
    ["unban", "NNNYNNN", as => ok(as("access", access())), () => admin("access", access({ banned: true }))],
    ["delete", "NNNNNNN", as => ok(as("delete", { email: target, confirm: target }))],
    ["allow recreation", "NNNNNNN", as => ok(as("allow-recreation", { email: target })), () => admin("delete", { email: target, confirm: target })],
    ["see requests", "NYYYYNN", as => Boolean(as("list").invitationRequests)],
    ["approve requests", "NYYYYNN", as => ok(as("invite-request", { email: target, app: "money", decision: "approve" })), () => request("pending")],
    ["invite", "NYYYNNN", as => ok(as("access", access({ emailInvited: true })))],
    ["remove invitation", "NNYYNNN", as => ok(as("access", access({ emailInvited: false }))), () => admin("access", access({ emailInvited: true }))],
    ["clear rejections", "NNYYNNN", as => ok(as("clear-rejections", { email: target })), () => request("declined")],
    ["clear all rejections", "NNNYNNN", as => ok(as("clear-all-rejections"))],
    ["turn off two apps", "NYYYNNN", as => ok(as("pause", { apps: ["files", "money"], phoneApps: [] }))],
    ["turn off many apps", "NNYYNNN", as => ok(as("pause", { apps: ["files", "money", "email"], phoneApps: ["files", "money", "email"] }))],
    ["turn off CM Apps", "NNNYNNN", as => ok(as("maintenance", { disabled: true }))],
    ["work while CM Apps is off", "NNYYNNN", as => ok(as("list")), () => admin("maintenance", { disabled: true })],
    ["see announcements", "NNYYNNN", as => Boolean(as("list").announcements)],
    ["turn off a banner", "NNYYNNN", as => ok(as("announcement-off", { id: live("banner") }))],
    ["turn off a popup", "NNYYNNN", as => ok(as("announcement-off", { id: live("popup") }))],
    ["send a banner", "NNNYNNN", as => ok(as("announcement-send", { kind: "banner", text: "Hi" }))],
    ["send a popup", "NNNYNNN", as => ok(as("announcement-send", { kind: "popup", text: "Hi" }))],
    ["edit an announcement", "NNNYNNN", as => ok(as("announcement-edit", { id: live("popup"), kind: "popup", text: "Hey" }))],
    ["open the design", "NNNYNYN", as => ok(as("layout"))],
    ["publish a design", "NNNYNYN", as => ok(as("layout-save", { layout: { menu: { mark: "Z" } } }))],
    ["undo a design", "NNNYNYN", as => ok(as("layout-undo"))],
    ["change a chosen app", "NNNYNNY", as => ok(as("app-settings-save", { app: "money", computer: {}, phone: {} }))],
    ["change another app", "NNNYNNN", as => ok(as("app-settings-save", { app: "cal", computer: {}, phone: {} }))],
    ...[1, 2, -1, -2].map(level => ["give " + level, "NNNYNNN", as => ok(as("role", { email: target, level }))]),
    ["give App administrator", "NNNYNNN", as => ok(as("role", { email: target, level: -4, adminApps: ["cal"] }))],
    ["give Mix", "NNNYNNN", as => ok(as("role", { email: target, level: -3, mix: [-1, -2] }))],
    ...[1, 2, -1, -2].map(level => ["remove " + level, "NNNYNNN", as => ok(as("role", { email: target, level: 0 })), () => role(target, { level })]),
    ["change Level 1 to 2", "NNNYNNN", as => ok(as("role", { email: target, level: 2 })), () => role(target, { level: 1 })],
    ...[3, 4].map(level => ["give " + level, "NNNNNNN", as => ok(as("role", { email: target, level }))]),
    ...[3, 4].map(level => ["remove " + level, "NNNNNNN", as => ok(as("role", { email: senior, level: 0 })), () => role(senior, { level })]),
    ["see suggestions", "NNNYNNN", as => Boolean(as("list").suggestions)],
    ["sort a suggestion", "NNNYNNN", as => ok(as("suggestion-status", { id: admin("list").suggestions[0].id, status: "done" })), suggest],
    ["delete a suggestion", "NNNYNNN", as => ok(as("suggestion-delete", { id: admin("list").suggestions[0].id })), suggest],
    ["see the log", "NNNYNNN", as => ok(as("audit"))],
    ["see exported logs", "NNNYNNN", as => ok(as("audit-exports"))]
  ];
  for (const [index, value] of roles.entries()) {
    const actor = "matrix-actor" + index + "@example.com";
    role(actor, value);
    const token = signIn(actor, "login").token;
    const as = (action, details) => call({ app: "login", token, action: "platform-admin-" + action, value: details });
    for (const [name, expected, attempt, prepare] of permissions) {
      admin("maintenance", { disabled: false });
      admin("pause", { apps: [], phoneApps: [] });
      admin("allow-recreation", { email: target });
      role(target, { level: 0 });
      role(helper, { level: -2 });
      role(senior, { level: 3 });
      admin("access", access({ emailInvited: false, moneyInvited: false }));
      for (const { id } of admin("list").announcements) admin("announcement-off", { id });
      for (const kind of ["banner", "popup"]) admin("announcement-send", { kind, text: "On" });
      admin("layout-save", { layout: { menu: { mark: "Y" } } });
      prepare?.();
      assert.equal(attempt(as), expected[index] === "Y", JSON.stringify(value) + " " + name);
    }
  }
  records.clear();
  for (const [key, value] of before) records.set(key, value);
}
console.log("Passed: every level can do exactly what the permissions list says.");
for (const folder of fs.readdirSync(".").filter(name => fs.existsSync(name + "/appearance.js") && name !== "docs")) {
  for (const file of ["appearance.js", "appearance.css", "session.js"]) {
    assert.equal(fs.readFileSync(folder + "/" + file, "utf8"), fs.readFileSync("docs/" + file, "utf8"), "Copy docs/" + file + " to " + folder);
  }
}
assert.equal(fs.readFileSync("diagrams-pages/google-drive.js", "utf8"), fs.readFileSync("auth/google-drive.js", "utf8"), "Copy auth/google-drive.js to diagrams-pages");
assert.equal(fs.readFileSync("pdf-pages/google-drive.js", "utf8"), fs.readFileSync("auth/google-drive.js", "utf8"), "Copy auth/google-drive.js to pdf-pages");
assert.equal(fs.readFileSync("compare-pages/google-drive.js", "utf8"), fs.readFileSync("auth/google-drive.js", "utf8"), "Copy auth/google-drive.js to compare-pages");
assert.equal(fs.readFileSync("scanner-pages/google-drive.js", "utf8"), fs.readFileSync("auth/google-drive.js", "utf8"), "Copy auth/google-drive.js to scanner-pages");
assert.equal(fs.readFileSync("sites-pages/colors.js", "utf8"), fs.readFileSync("palettes-pages/colors.js", "utf8"), "Copy palettes-pages/colors.js to sites-pages");
assert.equal(fs.readFileSync("countdowns-pages/countdown-dates.js", "utf8"), fs.readFileSync("docs/countdown-dates.js", "utf8"), "Copy docs/countdown-dates.js to countdowns-pages");
// Countdowns: what each person counts down to, and the dates worked out in the browser.
const datesPage = vm.createContext({ window: {}, Intl, Date });
vm.runInContext(fs.readFileSync("docs/countdown-dates.js", "utf8"), datesPage);
const dates = datesPage.window.cmCountdowns;
assert.deepEqual(vm.runInContext("[...COUNTDOWN_HOLIDAYS].sort()", context).join(), Object.keys(dates.holidays).sort().join());
for (const [id, from, day] of [["easter", "2026-12-25", "2027-03-28"], ["easter", "2027-03-28", "2027-03-28"], ["easter", "2027-03-29", "2028-04-16"],
  ["thanksgiving", "2026-12-25", "2027-11-25"], ["memorial", "2027-01-01", "2027-05-31"], ["memorial", "2028-01-01", "2028-05-29"],
  ["mother", "2027-01-01", "2027-05-09"], ["labor", "2027-01-01", "2027-09-06"], ["mlk", "2027-01-01", "2027-01-18"], ["newyear", "2026-12-25", "2027-01-01"],
  ["passover", "2027-01-01", "2027-04-22"], ["rosh", "2027-01-01", "2027-10-02"], ["hanukkah", "2027-01-01", "2027-12-25"],
  ["ramadan", "2027-01-01", "2027-02-08"], ["lunar", "2026-12-25", "2027-02-06"], ["diwali", "2027-01-01", "2027-10-29"], ["diwali", "2036-01-01", ""]]) {
  assert.equal(dates.holidayDay(id, from), day, id + " after " + from);
}
const entryOf = (item, today) => dates.entries({ items: [{ id: "a", title: "A", kind: "birthday", yearly: true, lead: 30, ...item }], holidays: {}, due: [], today })[0];
for (const [item, today, day, left, note] of [
  [{ day: "2010-12-25" }, "2026-12-25", "2026-12-25", 0, "Turning 16"], [{ day: "2010-12-24" }, "2026-12-25", "2027-12-24", 364, "Turning 17"],
  [{ day: "2012-02-29" }, "2027-02-01", "2027-02-28", 27, "Turning 15"], [{ day: "2012-02-29" }, "2028-02-01", "2028-02-29", 28, "Turning 16"],
  [{ day: "2000-01-02", noYear: true }, "2026-12-31", "2027-01-02", 2, ""], [{ day: "2026-12-25" }, "2026-12-25", "2026-12-25", 0, ""],
  [{ day: "2028-05-01", kind: "anniversary" }, "2026-12-25", "2028-05-01", 493, ""], [{ day: "2026-01-01", kind: "anniversary" }, "2026-12-25", "2027-01-01", 7, "1 year"],
  [{ day: "2026-12-20", kind: "trip", yearly: false }, "2026-12-25", "2026-12-20", -5, ""], [{ day: "2027-03-15", kind: "trip", yearly: false }, "2027-03-13", "2027-03-15", 2, ""]]) {
  const entry = entryOf(item, today);
  assert.deepEqual([entry.day, entry.left, entry.note], [day, left, note]);
}
assert.deepEqual([[30, 30], [31, 30], [0, 0], [0, -1], [365, 366], [-1, 366]].map(([left, lead]) => dates.onToday({ left, lead })), [true, false, true, false, true, false]);
const countdownsEmail = "countdowns-user@example.com";
assert.match(signIn(countdownsEmail, "countdowns", false).error, /invite-only/);
admin("invites", { email: countdownsEmail, countdownsInvited: true, checklistInvited: true });
const countdownsToken = signIn(countdownsEmail, "countdowns", false).token;
const countdowns = (action, value) => call({ app: "countdowns", token: countdownsToken, action: "countdowns-" + action, value });
const countdownsRecord = context.countdownsKey_(countdownsEmail);
assert.equal(call({ app: "countdowns", token: countdownsToken, action: "account" }).email, countdownsEmail);
assert.deepEqual(countdowns("list"), { items: [], holidays: {}, due: [], today: context.planningDay_() });
assert.equal(records.has(countdownsRecord), false);
const birthday = { id: crypto.randomUUID(), kind: "birthday", title: " Mom’s birthday ", day: "2000-04-05", yearly: true, noYear: true, lead: 30 };
assert.deepEqual(countdowns("save", birthday).items, [{ ...birthday, title: "Mom’s birthday" }]);
assert.equal(countdowns("save", birthday).items.length, 1);
assert.deepEqual(countdowns("save", { ...birthday, day: "1970-04-05", noYear: false, lead: 366 }).items[0].noYear, false);
for (const bad of [{ id: "x" }, { kind: "party" }, { title: " " }, { title: "x".repeat(81) }, { day: "2027-02-30" }, { day: "1899-01-01" }, { lead: 5 }, { lead: "30" }]) {
  assert.ok(countdowns("save", { ...birthday, ...bad }).error, JSON.stringify(bad));
}
// Holidays keep their own setting when the list is saved again.
assert.deepEqual(countdowns("holidays", { chosen: ["christmas", "easter"], lead: 30 }).holidays, { christmas: 30, easter: 30 });
assert.equal(countdowns("holiday", { id: "christmas", lead: 90 }).holidays.christmas, 90);
assert.deepEqual(countdowns("holidays", { chosen: ["christmas", "nye"], lead: 7 }).holidays, { christmas: 90, nye: 7 });
assert.deepEqual(countdowns("holiday", { id: "nye", lead: null }).holidays, { christmas: 90 });
for (const chosen of [["toString"], ["__proto__"], "christmas", null]) assert.match(countdowns("holidays", { chosen, lead: 30 }).error, /from the list/);
assert.match(countdowns("holiday", { id: "easter", lead: 7 }).error, /no longer/);
// Due dates follow the task: a new date moves the countdown, and finishing or deleting the task ends it.
const dueTask = { id: crypto.randomUUID(), title: "Essay", due: "2027-01-10", done: false };
const setTasks = tasks => records.set(context.checklistKey_(countdownsEmail), JSON.stringify(tasks));
setTasks([dueTask, { id: crypto.randomUUID(), title: "No date", done: false }, { id: crypto.randomUUID(), title: "Done", due: "2027-01-01", done: true }]);
assert.deepEqual(countdowns("list").due, [{ source: "task", id: dueTask.id, title: "Essay", day: "2027-01-10" }]);
assert.match(countdowns("follow", { source: "task", id: "gone", lead: 30 }).error, /no longer open/);
assert.equal(countdowns("follow", { source: "task", id: dueTask.id, lead: 30 }).due[0].lead, 30);
setTasks([{ ...dueTask, due: "2027-02-01" }]);
assert.deepEqual(countdowns("list").due, [{ source: "task", id: dueTask.id, title: "Essay", day: "2027-02-01", lead: 30 }]);
setTasks([{ ...dueTask, done: true }]);
assert.deepEqual(countdowns("list").due, []);
const follows = () => JSON.parse(records.get(countdownsRecord)).follows;
countdowns("follow", { source: "task", id: "other", lead: null });
assert.equal(follows().length, 1);
setTasks([]);
countdowns("follow", { source: "task", id: "other", lead: null });
assert.equal(follows().length, 0);
// Assignments come from School, for people who can use it. A failed read there forgets nothing.
{
  const listed = vm.runInContext('Object.hasOwn(PLATFORM_INVITABLE, "school")', context);
  if (!listed) vm.runInContext('PLATFORM_INVITABLE.school = "schoolInvited"', context);
  const realWork = context.schoolWork_;
  const account = records.get(context.platformUserKey_(countdownsEmail));
  context.schoolWork_ = () => [{ id: "abcdefghij", className: "Biology", title: "Lab", due: "2027-01-12", done: false }];
  assert.deepEqual(countdowns("list").due, []);
  records.set(context.platformUserKey_(countdownsEmail), JSON.stringify({ ...JSON.parse(account), schoolInvited: true }));
  assert.deepEqual(countdowns("follow", { source: "work", id: "abcdefghij", lead: 7 }).due,
    [{ source: "work", id: "abcdefghij", title: "Lab", day: "2027-01-12", note: "Biology", lead: 7 }]);
  context.schoolWork_ = () => { throw new Error("Unavailable"); };
  assert.deepEqual(countdowns("follow", { source: "task", id: "other", lead: null }).due, []);
  assert.equal(follows().length, 1);
  records.set(context.platformUserKey_(countdownsEmail), account);
  context.schoolWork_ = realWork;
  if (!listed) vm.runInContext("delete PLATFORM_INVITABLE.school", context);
}
// Today reads the same list, and only for people with Countdowns.
const countdownsHub = signIn(countdownsEmail, "login").token;
assert.equal(call({ app: "login", token: countdownsHub, action: "countdowns-list" }).items.length, 1);
assert.ok(call({ app: "login", token: countdownsHub, action: "countdowns-delete", value: { id: birthday.id } }).error);
assert.match(countdowns("nope").error, /Invalid Countdowns action/);
assert.match(call({ app: "countdowns", token: countdownsToken, action: "planning-list" }).error, /Invalid Countdowns action/);
// It stays small, and someone with a full list can still delete.
let fullAt = 0;
while (!fullAt) {
  const added = countdowns("save", { ...birthday, id: crypto.randomUUID(), title: "学".repeat(80) });
  if (added.error) { assert.match(added.error, /Delete one/); fullAt = countdowns("list").items.length; }
}
assert.ok(Buffer.byteLength(records.get(countdownsRecord)) <= 7000);
for (const { id } of countdowns("list").items) countdowns("delete", { id });
for (let index = 0; index < 60; index++) assert.equal(countdowns("save", { ...birthday, id: crypto.randomUUID(), title: "Birthday number " + index }).error, undefined);
assert.match(countdowns("save", { ...birthday, id: crypto.randomUUID() }).error, /up to 60/);
assert.equal(countdowns("delete", { id: countdowns("list").items[0].id }).items.length, 59);
admin("invites", { email: countdownsEmail, countdownsInvited: false });
assert.match(countdowns("list").error, /invite-only/);
assert.match(call({ app: "login", token: countdownsHub, action: "countdowns-list" }).error, /invite-only/);
admin("delete", { email: countdownsEmail, confirm: countdownsEmail });
assert.equal(records.has(countdownsRecord), false);
console.log("Passed: Countdowns dates, holidays, due dates from other apps, Today, access and size limits.");

// Memory jar: a moment a day, sealed until December 31.
{
  const email = "memories-user@example.com";
  assert.match(signIn(email, "memories", false).error, /invite-only/);
  admin("invites", { email, memoriesInvited: true });
  const token = signIn(email, "memories", false).token, hub = signIn(email, "login").token;
  const jar = (action, value) => call({ app: "memories", token, action: "memories-" + action, value });
  const today = value => call({ app: "login", token: hub, action: value ? "memories-save" : "memories-today", value });
  const realDay = context.planningDay_;
  let now = "2026-12-29";
  context.planningDay_ = () => now;
  const photo = "/9j/" + "A".repeat(100000);
  assert.equal(call({ app: "memories", token, action: "account" }).email, email);
  assert.deepEqual(jar("list"), { today: now, yesterday: "2026-12-28", missed: true, moment: null, jars: [] });
  assert.deepEqual(today(), { today: now, added: false, count: 0, opened: null });
  for (const bad of [{ text: " " }, { text: "x".repeat(601) }, { day: "2026-12-30" }, { day: "2026-12-27" }, { day: "__proto__" }, { photo: "<svg>" }, { photo: "/9j/" + "A".repeat(140000) }, { photo: 5 }]) {
    assert.ok(jar("save", { day: now, text: "Fine", ...bad }).error, JSON.stringify(bad).slice(0, 60));
  }
  assert.deepEqual(jar("list").jars, []);
  assert.deepEqual(jar("save", { day: now, text: " Snow day ", photo }).moment, { text: "Snow day", photo: true });
  assert.equal(jar("photo", { day: now }).photo, photo);
  // Changing the words keeps the photo.
  assert.deepEqual(jar("save", { day: now, text: "Big snow day" }).moment, { text: "Big snow day", photo: true });
  assert.deepEqual(jar("save", { day: now, text: "Big snow day", photo: null }).moment, { text: "Big snow day", photo: false });
  assert.equal(jar("photo", { day: now }).photo, null);
  jar("save", { day: now, text: "Big snow day", photo });
  // Yesterday's can be added once. A second try with the same words is a lost reply.
  const missed = { day: "2026-12-28", text: "Pancakes" };
  assert.equal(jar("save", missed).missed, false);
  assert.equal(jar("save", missed).error, undefined);
  assert.match(jar("save", { ...missed, text: "Waffles" }).error, /already in the jar/);
  assert.match(jar("delete", { day: missed.day }).error, /sealed/);
  // The next day it's sealed, and no answer has its words.
  now = "2026-12-30";
  const sealed = jar("list");
  assert.deepEqual(sealed.jars, [{ year: "2026", count: 2, open: false }]);
  assert.ok(!JSON.stringify(sealed).includes("snow"));
  for (const [action, value] of [["year", { year: "2026" }], ["photo", { day: "2026-12-29" }], ["open", { year: "2026", days: ["2026-12-29"] }], ["delete", { day: "2026-12-29" }]]) {
    assert.match(jar(action, value).error, /sealed/, action);
  }
  assert.equal(today({ day: now, text: "From Today" }).moment.text, "From Today");
  assert.deepEqual(today(), { today: now, added: true, count: 3, opened: null });
  assert.equal(jar("delete", { day: now }).moment, null);
  jar("save", { day: now, text: "Movie night" });
  // December 31.
  now = "2026-12-31";
  assert.deepEqual(jar("list").jars, [{ year: "2026", count: 3, open: true, folded: 3 }]);
  assert.deepEqual(jar("year", { year: "2026" }).moments.map(item => [item.day.slice(8), item.text, item.photo, item.open]),
    [["28", "Pancakes", false, false], ["29", "Big snow day", true, false], ["30", "Movie night", false, false]]);
  assert.equal(jar("photo", { day: "2026-12-29" }).photo, photo);
  assert.deepEqual(jar("open", { year: "2026", days: ["2026-12-28", "2026-01-01"] }).jar, { year: "2026", count: 3, open: true, folded: 2 });
  assert.ok(jar("open", { year: "2026", days: ["__proto__"] }).error);
  assert.equal(today().opened.folded, 2);
  jar("save", { day: now, text: "Fireworks" });
  // A new year starts an empty jar. The old one stays open, and leaves Today after two weeks.
  now = "2027-01-01";
  assert.deepEqual([jar("list").jars[0].folded, today().count, today().added], [3, 0, false]);
  jar("save", { day: now, text: "New start" });
  assert.deepEqual(jar("list").jars.map(item => [item.year, item.count, item.open]), [["2027", 1, false], ["2026", 4, true]]);
  now = "2027-01-14";
  assert.equal(today().opened.year, "2026");
  now = "2027-01-15";
  assert.equal(today().opened, null);
  assert.equal(jar("delete", { day: "2026-12-29" }).jars[1].count, 3);
  assert.equal([...cloud.keys()].filter(key => key.startsWith("memoryphotos.")).length, 0);
  for (const { day } of jar("year", { year: "2026" }).moments) jar("delete", { day });
  assert.deepEqual(jar("list").jars.map(item => item.year), ["2027"]);
  // A full year of the longest moments still fits in one record of the storage service.
  const longest = Object.fromEntries(Array.from({ length: 366 }, (_, index) => [context.planningShift_("2028-01-01", index), { text: "学".repeat(600), photo: true, open: true }]));
  assert.ok(Buffer.byteLength(JSON.stringify(longest)) < 1000000);
  // Nobody else can read it, Today can't open it, and other apps don't take long requests.
  assert.match(call({ app: "login", token: hub, action: "memories-year", value: { year: "2026" } }).error, /./);
  assert.ok(call({ app: "login", token: hub, action: "memories-save", value: { day: now, text: "Photo", photo } }).error);
  admin("invites", { email: "memories-other@example.com", memoriesInvited: true });
  assert.deepEqual(call({ app: "memories", token: signIn("memories-other@example.com", "memories", false).token, action: "memories-list" }).jars, []);
  storageDown = true;
  assert.match(jar("save", { day: now, text: "Lost" }).error, /reached right now/);
  storageDown = false;
  jar("save", { day: now, text: "Last", photo });
  admin("invites", { email, memoriesInvited: false });
  assert.match(jar("list").error, /invite-only/);
  assert.match(today().error, /invite-only/);
  admin("delete", { email, confirm: email });
  assert.ok(![...cloud.keys()].some(key => key.startsWith(context.memoriesPrefix_(email)) || key.startsWith(context.memoryPhotosPrefix_(email))));
  context.planningDay_ = realDay;
  console.log("Passed: Memory jar days, photos, sealing, opening, Today, access and size limits.");
}
// Focus: the timer is kept on the server, and finished time counts toward a class, a task or a name.
const focusEmail = "focus-user@example.com";
assert.match(signIn(focusEmail, "focus", false).error, /invite-only/);
admin("invites", { email: focusEmail, focusInvited: true, checklistInvited: true });
const focusToken = signIn(focusEmail, "focus", false).token;
const focus = (action, value) => call({ app: "focus", token: focusToken, action: "focus-" + action, value });
const focusRecord = "focus." + context.emailDigest_(focusEmail);
const readFocus = () => JSON.parse(records.get(focusRecord));
const rewindFocus = minutes => {
  const saved = readFocus();
  saved.timer.start -= minutes * 60000;
  if (saved.timer.pausedAt) saved.timer.pausedAt -= minutes * 60000;
  records.set(focusRecord, JSON.stringify(saved));
};
assert.equal(call({ app: "focus", token: focusToken, action: "account" }).email, focusEmail);
assert.deepEqual(focus("list").sources, []);
assert.equal(records.has(focusRecord), false);
const focusTask = { id: crypto.randomUUID(), title: "Essay outline", done: false };
records.set(context.checklistKey_(focusEmail), JSON.stringify([focusTask, { id: crypto.randomUUID(), title: "Done", done: true }]));
assert.deepEqual(focus("list").sources, [{ kind: "task", id: focusTask.id, title: "Essay outline" }]);
for (const minutes of [0, 1.5, 241, "25", undefined]) assert.match(focus("start", { id: crypto.randomUUID(), minutes }).error, /minutes/);
assert.match(focus("start", { id: "x", minutes: 25 }).error, /again/);
assert.match(focus("start", { id: crypto.randomUUID(), minutes: 25, target: { kind: "task", id: "gone" } }).error, /no longer available/);
assert.match(focus("start", { id: crypto.randomUUID(), minutes: 25, target: { kind: "class", id: "gone" } }).error, /no longer available/);
const firstFocus = { id: crypto.randomUUID(), minutes: 25, target: { kind: "task", id: focusTask.id } };
assert.equal(focus("start", firstFocus).timer.minutes, 25);
assert.equal(focus("start", firstFocus).error, undefined);
assert.match(focus("start", { id: crypto.randomUUID(), minutes: 25 }).error, /already running/);
// Paused time doesn't count.
focus("pause", { id: firstFocus.id });
rewindFocus(10);
const pausedFocus = readFocus();
pausedFocus.timer.start -= 7 * 60000;
records.set(focusRecord, JSON.stringify(pausedFocus));
assert.equal(focus("list").timer.id, firstFocus.id);
focus("resume", { id: firstFocus.id });
const finishedFocus = focus("finish", { id: firstFocus.id });
assert.deepEqual(finishedFocus.ended, { minutes: 7, title: "Essay outline" });
assert.equal(finishedFocus.timer, null);
assert.equal(finishedFocus.days[finishedFocus.today], 7);
assert.equal(focus("finish", { id: firstFocus.id }).ended, undefined);
// A timer that ran out while nothing was open is logged once, at its full length.
const lateFocus = { id: crypto.randomUUID(), minutes: 30, target: { kind: "other", title: " Reading " } };
focus("start", lateFocus);
rewindFocus(45);
const lateResult = focus("list");
assert.deepEqual(lateResult.ended, { minutes: 30, title: "Reading", complete: true });
assert.equal(focus("list").ended, undefined);
assert.equal(focus("list").sessions.length, 2);
// Breaks and discarded sessions aren't logged.
const restFocus = crypto.randomUUID();
focus("start", { id: restFocus, minutes: 5, rest: true });
rewindFocus(6);
assert.deepEqual(focus("list").ended, { rest: true, minutes: 5, complete: true });
const discardedFocus = crypto.randomUUID();
focus("start", { id: discardedFocus, minutes: 25 });
rewindFocus(9);
assert.equal(focus("cancel", { id: discardedFocus }).sessions.length, 2);
// Time added by hand, then corrected and deleted. A finished task keeps its name.
const focusToday = focus("list").today;
for (const day of ["2020-01-01", context.planningShift_(focusToday, 1), "nope"]) assert.match(focus("add", { id: crypto.randomUUID(), day, minutes: 10 }).error, /last 60 days/);
const addedFocus = { id: crypto.randomUUID(), day: context.planningShift_(focusToday, -1), minutes: 40, target: { kind: "task", id: focusTask.id } };
assert.equal(focus("add", addedFocus).days[addedFocus.day], 40);
assert.equal(focus("add", addedFocus).days[addedFocus.day], 40);
records.set(context.checklistKey_(focusEmail), JSON.stringify([]));
const editedFocus = focus("edit", { id: addedFocus.id, minutes: 20, target: addedFocus.target });
assert.equal(editedFocus.days[addedFocus.day], 20);
assert.equal(editedFocus.targets.find(target => target.kind === "task").minutes, 27);
assert.equal(focus("edit", { id: addedFocus.id, minutes: 20, target: { kind: "other", title: "READING" } }).targets.find(target => target.id === "reading").minutes, 50);
assert.equal(focus("delete", { id: addedFocus.id }).days[addedFocus.day], undefined);
assert.match(focus("delete", { id: addedFocus.id }).error, /no longer listed/);
assert.match(focus("goal", { goal: 0 }).error, /goal/);
assert.equal(focus("goal", { goal: 90 }).goal, 90);
// Classes come from School, for people who can use it.
const schoolListed = vm.runInContext('Object.hasOwn(PLATFORM_INVITABLE, "school")', context);
if (!schoolListed) vm.runInContext('PLATFORM_INVITABLE.school = "schoolInvited"', context);
const realClasses = context.schoolClasses_;
context.schoolClasses_ = () => [{ id: "bio", title: "Biology" }];
assert.deepEqual(focus("list").sources, []);
const schoolAccount = JSON.parse(records.get(context.platformUserKey_(focusEmail)));
records.set(context.platformUserKey_(focusEmail), JSON.stringify({ ...schoolAccount, schoolInvited: true }));
assert.deepEqual(focus("list").sources, [{ kind: "class", id: "bio", title: "Biology" }]);
assert.equal(focus("add", { id: crypto.randomUUID(), day: focusToday, minutes: 10, target: { kind: "class", id: "bio" } }).targets.at(-1).title, "Biology");
records.set(context.platformUserKey_(focusEmail), JSON.stringify(schoolAccount));
context.schoolClasses_ = realClasses;
if (!schoolListed) vm.runInContext('delete PLATFORM_INVITABLE.school', context);
// A heavy user stays small, and totals keep counting sessions that are no longer listed.
const beforeMany = Object.values(focus("list").days).reduce((sum, minutes) => sum + minutes, 0);
for (let index = 0; index < 90; index++) {
  const result = focus("add", { id: crypto.randomUUID(), day: context.planningShift_(focusToday, -(index % 50)), minutes: 10,
    target: { kind: "other", title: "学".repeat(70) + index % 30 } });
  assert.equal(result.error, undefined);
}
const manyFocus = focus("list");
assert.ok(Buffer.byteLength(records.get(focusRecord)) <= 6000);
assert.ok(manyFocus.sessions.length <= 60 && manyFocus.targets.length <= 20);
assert.ok(manyFocus.sessions.every(session => manyFocus.targets.some(target => target.key === session.target)));
assert.equal(Object.values(manyFocus.days).reduce((sum, minutes) => sum + minutes, 0), beforeMany + 900);
assert.match(focus("nope").error, /Invalid Focus action/);
admin("invites", { email: focusEmail, focusInvited: false });
assert.match(focus("list").error, /invite-only/);
admin("delete", { email: focusEmail, confirm: focusEmail });
assert.equal(records.has(focusRecord), false);
console.log("Passed: Focus timer, breaks, sessions, totals, School classes, access and size limits.");
const phoneSize = file => fs.readFileSync(file, "utf8").match(/const phone = matchMedia\((".*?")\);/)[1];
for (const file of ["shopping.js", "shopping.css"]) assert.equal(fs.readFileSync("errands-pages/" + file, "utf8"), fs.readFileSync("recipes-pages/" + file, "utf8"), file);
assert.equal(phoneSize("docs/session.js"), phoneSize("docs/appearance.js"));
// Phones and computers keep separate settings.
const deviceEmail = "device-user@example.com";
const deviceLogin = signIn(deviceEmail, "login").token;
const deviceCal = signIn(deviceEmail, "cal").token;
const device = (phone, action, value, app = "login") =>
  call({ app, token: app === "cal" ? deviceCal : deviceLogin, action, value, phone });
const access = phone => device(phone, "theme-get").appAccess.cal;
assert.deepEqual(admin("pause", { apps: ["cal"] }), {});
assert.deepEqual([access(false), access(true)], [false, false]);
assert.equal(device(true, "account", undefined, "cal").error, "This app is temporarily unavailable.");
assert.deepEqual(admin("pause", { apps: [], phoneApps: ["cal"] }), {});
assert.deepEqual([access(false), access(true)], [true, false]);
assert.deepEqual([admin("list").paused, admin("list").pausedPhone], [[], ["cal"]]);
assert.match(device(true, "account", undefined, "cal").error, /turned off on phones.*use it on a computer/);
assert.equal(device(true, "account", undefined, "cal").turnedOff, true);
assert.equal(device(false, "account", undefined, "cal").email, deviceEmail);
// An older Administration page changes computers only, once phones have their own list.
admin("pause", { apps: ["files"] });
assert.deepEqual(admin("list").pausedPhone, ["cal"]);
// A token from a phone still counts as one for services that don't say.
admin("pause", { apps: [], phoneApps: [] });
const phoneTicket = context.issueTicket_(deviceEmail, "cal", state);
const phoneCal = call({ token: phoneTicket, app: "cal", action: "exchange", verifier, phone: true }).token;
admin("pause", { apps: [], phoneApps: ["cal"] });
assert.match(call({ token: phoneCal, app: "cal", action: "account" }).error, /phones/);
assert.equal(call({ token: phoneCal, app: "cal", action: "account", phone: false }).email, deviceEmail);
admin("pause", { apps: [], phoneApps: [] });
// Restrictions for one person.
admin("access", { email: deviceEmail, banned: false, apps: ["cal"] });
assert.deepEqual([access(false), access(true)], [false, false]);
admin("access", { email: deviceEmail, banned: false, apps: ["cal"], phoneApps: [] });
assert.deepEqual([access(false), access(true)], [false, true]);
const deviceLog = admin("audit").entries.find(entry => entry.target === deviceEmail && entry.details.restrictedPhone).details;
assert.deepEqual([deviceLog.restrictedComputer, deviceLog.restrictedPhone, deviceLog.restricted], [["cal"], [], undefined]);
admin("access", { email: deviceEmail, banned: false, apps: [], phoneApps: [] });
// Up to two apps on each for Level 2, who can still save around what the owner turned off.
const deviceAdmin = "device-admin@example.com";
admin("role", { email: deviceAdmin, level: 2 });
const deviceAdminToken = signIn(deviceAdmin, "login").token;
const pauseAs = value => call({ app: "login", token: deviceAdminToken, action: "platform-admin-pause", value });
assert.match(pauseAs({ apps: [], phoneApps: ["cal", "files", "email"] }).error, /up to two/);
admin("pause", { apps: [], phoneApps: ["cal", "files", "email"] });
assert.deepEqual(pauseAs({ apps: ["money"], phoneApps: ["cal", "files", "email"] }), {});
assert.match(pauseAs({ apps: ["money"], phoneApps: ["cal", "files", "email", "home"] }).error, /up to two/);
admin("pause", { apps: [], phoneApps: [] });
// All of CM Apps.
assert.match(admin("maintenance", { disabled: true, device: "tablet" }).error, /computers or phones/);
admin("maintenance", { disabled: true, device: "phone" });
assert.match(device(true, "theme-get").error, /CM Apps is turned off on phones/);
assert.equal(device(false, "theme-get").error, undefined);
assert.deepEqual([admin("list").maintenance, admin("list").maintenancePhone], [false, true]);
admin("maintenance", { disabled: true });
assert.equal(device(false, "theme-get").error, "CM Apps is temporarily disabled.");
admin("maintenance", { disabled: false });
assert.equal(device(true, "theme-get").error, undefined);
// Personal settings: saving on one device never changes the other.
device(false, "theme-save", { theme: "dark" });
assert.deepEqual([device(false, "theme-get").theme, device(true, "theme-get").theme], ["dark", "light"]);
device(true, "theme-save", { theme: "dark" });
device(false, "theme-save", { theme: "light" });
assert.deepEqual([device(false, "theme-get").theme, device(true, "theme-get").theme], ["light", "dark"]);
device(true, "spaces-preferences", { invitations: false, assignments: true, polls: true });
assert.deepEqual([false, true].map(phone => device(phone, "spaces-list").preferences.invitations), [true, false]);
device(false, "everyday-preferences", { showBillTitles: true });
assert.deepEqual([false, true].map(phone => device(phone, "everyday-list").preferences.showBillTitles), [true, false]);
console.log("Passed: separate phone and computer settings for apps, restrictions, availability and preferences.");
// Forms keeps forms and answers in its own service (forms/worker.js) and asks here who may use it.
const formOwner = "form-owner@example.com";
assert.match(signIn(formOwner, "forms").error, /invite-only/);
assert.equal(admin("invites", { email: formOwner, formsInvited: true }).error, undefined);
const formToken = signIn(formOwner, "forms").token;
const { grant: formGrant } = call({ app: "forms", token: formToken, action: "account" });
const formOpen = (token = formGrant, value, phone) => call({ app: "forms", token, action: "form-open", value, phone });
assert.deepEqual(formOpen(), {});
assert.match(formOpen(formToken).error, /Sign in/);
for (const app of ["forms", "login", "checklist"]) assert.match(call({ app, token: formGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "forms", token: formToken, action: "list" }).error, /Invalid Forms/);
assert.equal(admin("pause", { apps: ["forms"], phoneApps: [] }).error, undefined);
assert.match(formOpen().error, /turned off on computers/);
assert.deepEqual(formOpen(formGrant, undefined, true), {});
admin("pause", { apps: [], phoneApps: [] });
assert.equal(admin("invites", { email: formOwner, formsInvited: false }).error, undefined);
assert.match(formOpen().error, /available/);
assert.deepEqual(formOpen(formGrant, { check: true }), {});
assert.deepEqual(admin("delete", { email: formOwner, confirm: formOwner }), {});
assert.deepEqual(formOpen(formGrant, { check: true }), { gone: true, email: formOwner });
console.log("Passed: Forms access for its owner, and forms that stay open while the owner is signed out.");
// File drop keeps links and files in its own service (drop/worker.js) and asks here who may use it.
const dropOwner = "drop-owner@example.com";
assert.match(signIn(dropOwner, "drop").error, /invite-only/);
assert.equal(admin("invites", { email: dropOwner, dropInvited: true }).error, undefined);
const dropToken = signIn(dropOwner, "drop").token;
const { grant: dropGrant } = call({ app: "drop", token: dropToken, action: "account" });
const dropOpen = (token = dropGrant, value, phone) => call({ app: "drop", token, action: "drop-open", value, phone });
assert.deepEqual(dropOpen(), {});
for (const token of [dropToken, formGrant]) assert.match(dropOpen(token).error, /Sign in/);
for (const app of ["drop", "forms", "login"]) assert.match(call({ app, token: dropGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "drop", token: dropToken, action: "list" }).error, /Invalid File drop/);
assert.equal(admin("pause", { apps: ["drop"], phoneApps: [] }).error, undefined);
assert.match(dropOpen().error, /turned off on computers/);
assert.deepEqual(dropOpen(dropGrant, undefined, true), {});
admin("pause", { apps: [], phoneApps: [] });
assert.equal(admin("invites", { email: dropOwner, dropInvited: false }).error, undefined);
assert.match(dropOpen().error, /available/);
assert.deepEqual(admin("delete", { email: dropOwner, confirm: dropOwner }), {});
assert.deepEqual(dropOpen(dropGrant, { check: true }), { gone: true, email: dropOwner });
console.log("Passed: File drop access for its owner, and links that stay open while the owner is signed out.");
// Shared album keeps albums and photos in its own service (albums/worker.js) and works the same way.
const albumsOwner = "albums-owner@example.com";
assert.match(signIn(albumsOwner, "albums").error, /invite-only/);
assert.equal(admin("invites", { email: albumsOwner, albumsInvited: true }).error, undefined);
const albumsToken = signIn(albumsOwner, "albums").token;
const { grant: albumsGrant } = call({ app: "albums", token: albumsToken, action: "account" });
const albumsOpen = (token = albumsGrant, value) => call({ app: "albums", token, action: "albums-open", value });
assert.deepEqual(albumsOpen(), {});
assert.match(albumsOpen(albumsToken).error, /Sign in/);
assert.match(albumsOpen(formGrant).error, /Sign in/);
assert.match(call({ app: "albums", token: albumsGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "albums", token: albumsToken, action: "list" }).error, /Invalid Shared album/);
assert.equal(admin("invites", { email: albumsOwner, albumsInvited: false }).error, undefined);
assert.match(albumsOpen().error, /available/);
assert.deepEqual(admin("delete", { email: albumsOwner, confirm: albumsOwner }), {});
assert.deepEqual(albumsOpen(albumsGrant, { check: true }), { gone: true, email: albumsOwner });
console.log("Passed: Shared album access for its owner, and albums that stay open while the owner is signed out.");
// Song requests keeps events in its own service (songs/worker.js) and asks here who may run them.
const songsOwner = "songs-owner@example.com";
assert.match(signIn(songsOwner, "songs").error, /invite-only/);
assert.equal(admin("invites", { email: songsOwner, songsInvited: true }).error, undefined);
const songsToken = signIn(songsOwner, "songs").token;
const { grant: songsGrant } = call({ app: "songs", token: songsToken, action: "account" });
const songsOpen = (token = songsGrant, value) => call({ app: "songs", token, action: "songs-open", value });
assert.deepEqual(songsOpen(), {});
for (const wrong of [songsToken, formGrant]) assert.match(songsOpen(wrong).error, /Sign in/);
for (const app of ["songs", "login"]) assert.match(call({ app, token: songsGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "songs", token: songsToken, action: "list" }).error, /Invalid Song requests/);
assert.equal(admin("invites", { email: songsOwner, songsInvited: false }).error, undefined);
assert.match(songsOpen().error, /available/);
assert.deepEqual(admin("delete", { email: songsOwner, confirm: songsOwner }), {});
assert.deepEqual(songsOpen(songsGrant, { check: true }), { gone: true, email: songsOwner });
console.log("Passed: Song requests access for the person running events.");
// Photo booth keeps booths and strips in its own service (booth/worker.js) and works the same way.
const boothOwner = "booth-owner@example.com";
assert.match(signIn(boothOwner, "booth").error, /invite-only/);
assert.equal(admin("invites", { email: boothOwner, boothInvited: true }).error, undefined);
const boothToken = signIn(boothOwner, "booth").token;
const { grant: boothGrant } = call({ app: "booth", token: boothToken, action: "account" });
const boothOpen = (token = boothGrant, value) => call({ app: "booth", token, action: "booth-open", value });
assert.deepEqual(boothOpen(), {});
assert.match(boothOpen(boothToken).error, /Sign in/);
assert.match(boothOpen(formGrant).error, /Sign in/);
assert.match(call({ app: "booth", token: boothGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "booth", token: boothToken, action: "list" }).error, /Invalid Photo booth/);
assert.equal(admin("invites", { email: boothOwner, boothInvited: false }).error, undefined);
assert.match(boothOpen().error, /available/);
assert.deepEqual(admin("delete", { email: boothOwner, confirm: boothOwner }), {});
assert.deepEqual(boothOpen(boothGrant, { check: true }), { gone: true, email: boothOwner });
console.log("Passed: Photo booth access for its owner, and booths that work while the owner is signed out.");

// Scoreboard keeps scores in its own service (scoreboard/worker.js) and asks here who may use it.
const scoreboardOwner = "scoreboard-owner@example.com";
assert.match(signIn(scoreboardOwner, "scoreboard").error, /invite-only/);
assert.equal(admin("invites", { email: scoreboardOwner, scoreboardInvited: true }).error, undefined);
const scoreboardToken = signIn(scoreboardOwner, "scoreboard").token;
const { grant: scoreboardGrant } = call({ app: "scoreboard", token: scoreboardToken, action: "account" });
const scoreboardOpen = (token = scoreboardGrant, value) => call({ app: "scoreboard", token, action: "scoreboard-open", value });
assert.deepEqual(scoreboardOpen(), {});
for (const wrong of [scoreboardToken, formGrant]) assert.match(scoreboardOpen(wrong).error, /Sign in/);
for (const app of ["scoreboard", "login"]) assert.match(call({ app, token: scoreboardGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "scoreboard", token: scoreboardToken, action: "list" }).error, /Invalid Scoreboard/);
assert.equal(admin("invites", { email: scoreboardOwner, scoreboardInvited: false }).error, undefined);
assert.match(scoreboardOpen().error, /available/);
assert.deepEqual(admin("delete", { email: scoreboardOwner, confirm: scoreboardOwner }), {});
assert.deepEqual(scoreboardOpen(scoreboardGrant, { check: true }), { gone: true, email: scoreboardOwner });
console.log("Passed: Scoreboard access for the owner of a scoreboard.");
// Guest book keeps books and pages in its own service (guestbook/worker.js) and asks here who may use it.
const bookOwner = "book-owner@example.com";
assert.match(signIn(bookOwner, "guestbook").error, /invite-only/);
assert.equal(admin("invites", { email: bookOwner, guestbookInvited: true }).error, undefined);
const bookToken = signIn(bookOwner, "guestbook").token;
const { grant: bookGrant } = call({ app: "guestbook", token: bookToken, action: "account" });
const bookOpen = (token = bookGrant, value, phone) => call({ app: "guestbook", token, action: "guestbook-open", value, phone });
assert.deepEqual(bookOpen(), {});
assert.match(bookOpen(bookToken).error, /Sign in/);
for (const app of ["guestbook", "login", "forms"]) assert.match(call({ app, token: bookGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "guestbook", token: bookToken, action: "list" }).error, /Invalid Guest book/);
assert.equal(admin("invites", { email: bookOwner, guestbookInvited: false }).error, undefined);
assert.match(bookOpen().error, /available/);
assert.deepEqual(admin("delete", { email: bookOwner, confirm: bookOwner }), {});
assert.deepEqual(bookOpen(bookGrant, { check: true }), { gone: true, email: bookOwner });
console.log("Passed: Guest book access for its owner, and books that stay open while the owner is signed out.");

// Kiosk keeps kiosks and visitor lists in its own service (kiosk/worker.js) and asks here who may use it.
const deskOwner = "kiosk-owner@example.com";
assert.match(signIn(deskOwner, "kiosk").error, /invite-only/);
assert.equal(admin("invites", { email: deskOwner, kioskInvited: true }).error, undefined);
const deskToken = signIn(deskOwner, "kiosk").token;
const { grant: deskGrant } = call({ app: "kiosk", token: deskToken, action: "account" });
const deskOpen = (token = deskGrant, value, phone) => call({ app: "kiosk", token, action: "kiosk-open", value, phone });
assert.deepEqual(deskOpen(), {});
assert.match(deskOpen(deskToken).error, /Sign in/);
assert.match(call({ app: "forms", token: deskGrant, action: "form-open" }).error, /Sign in/);
for (const app of ["kiosk", "login", "checklist"]) assert.match(call({ app, token: deskGrant, action: "account" }).error, /Sign in/);
assert.match(call({ app: "kiosk", token: deskToken, action: "list" }).error, /Invalid Kiosk/);
assert.equal(admin("pause", { apps: ["kiosk"], phoneApps: [] }).error, undefined);
assert.match(deskOpen().error, /turned off on computers/);
admin("pause", { apps: [], phoneApps: [] });
assert.equal(admin("invites", { email: deskOwner, kioskInvited: false }).error, undefined);
assert.match(deskOpen().error, /available/);
assert.deepEqual(admin("delete", { email: deskOwner, confirm: deskOwner }), {});
assert.deepEqual(deskOpen(deskGrant, { check: true }), { gone: true, email: deskOwner });
console.log("Passed: Kiosk access for its owner, and kiosks that keep running while the owner is signed out.");

// When the store that every app shares is full, people can still sign in, use what they have and sign out,
// and the owner can still open Administration to make room.
const fullEmail = "full-store@example.com";
const beforeFull = signIn(fullEmail, "checklist").token;
const realSet = Map.prototype.set.bind(records);
const size = () => [...records].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
const limit = size();
records.set = (key, value) => {
  if (value.length > (records.get(key)?.length ?? -key.length) && size() + value.length - (records.get(key)?.length ?? -key.length) > limit) throw new Error("You have exceeded the property storage quota.");
  return realSet(key, value);
};
const fullTicket = context.issueTicket_(fullEmail, "checklist", state);
const duringFull = call({ token: fullTicket, action: "exchange", verifier }).token;
assert.ok(duringFull);
for (const token of [beforeFull, duringFull, duringFull]) assert.ok(Array.isArray(call({ token, action: "list" }).tasks));
assert.match(call({ token: duringFull, action: "add", value: "x".repeat(150) }).error, /quota/);
assert.equal(call({ token: duringFull, action: "signout" }).error, undefined);
assert.match(call({ token: duringFull, action: "list" }).error, /Sign in/);
assert.ok(call({ token: beforeFull, action: "list" }).tasks);
const fullOwner = signIn("owner@example.com", "login").token;
const fullList = call({ app: "login", token: fullOwner, action: "platform-admin-list" });
assert.ok(fullList.storage.used > 1000 && fullList.storage.limit === 500000);
delete records.set;
console.log("Passed: signing in, signing out and Administration still work when the shared store is full.");
// Shared sign-in service (auth/worker.js): signed requests only, no wider access than a normal sign-in.
const authKey = crypto.randomBytes(32).toString("hex");
const assertion = (claims, key = authKey) => {
  const payload = Buffer.from(JSON.stringify({ expires: Date.now() + 60000, ...claims })).toString("base64url");
  return payload + "." + crypto.createHmac("sha256", key).update("assertion." + payload).digest("base64url");
};
const auth = (action, claims, key) => call({ app: "login", action, value: { assertion: assertion({ action, ...claims }, key) } });
const sharedUser = "Shared.Signin@example.com";
// Stands in for the service's /verify address.
const otherFetch = context.UrlFetchApp.fetch;
context.UrlFetchApp = { fetch(url, options) {
  if (url !== "https://signin.charlesmaus.com/verify") return otherFetch(url, options);
  const [payload, signature] = options.payload.split(".");
  const good = signature === crypto.createHmac("sha256", authKey).update("assertion." + payload).digest("base64url");
  return { getResponseCode: () => good ? 204 : 403 };
} };
assert.match(auth("auth-needs", { email: sharedUser }, "0".repeat(64)).error, /Sign in/);
assert.match(call({ app: "login", action: "auth-needs" }).error, /Sign in/);
assert.match(call({ app: "login", action: "auth-session", value: { assertion: assertion({ action: "auth-needs", email: sharedUser }) } }).error, /Sign in/);
assert.match(auth("auth-needs", { email: sharedUser, expires: Date.now() - 1 }).error, /Sign in/);
assert.equal(auth("auth-needs", { email: sharedUser }).needs.length, 0);
const sharedPolicy = change => {
  const key = context.platformUserKey_(sharedUser);
  records.set(key, JSON.stringify({ ...JSON.parse(records.get(key)), ...change }));
};
sharedPolicy({ calInvited: true, messagingInvited: true, checklistInvited: true });
assert.equal(auth("auth-needs", { email: sharedUser.toLowerCase() }).needs.join(), "calendar,send");
sharedPolicy({ documentInvited: true, emailInvited: true });
assert.equal(auth("auth-needs", { email: sharedUser }).needs.join(), "drive,calendar,mail,send");
// Diagrams saves to Google Drive too.
sharedPolicy({ documentInvited: false, diagramsInvited: true });
assert.equal(auth("auth-needs", { email: sharedUser }).needs.join(), "drive,calendar,mail,send");
const diagramsSession = auth("auth-session", { email: sharedUser.toLowerCase(), app: "diagrams", parent: "diagrams-browser", until: Date.now() + 86400000 });
const diagramsApp = action => call({ app: "diagrams", token: diagramsSession.token, action, value: {} });
assert.equal(diagramsApp("account").email.toLowerCase(), sharedUser.toLowerCase());
for (const action of ["list", "share-invite", "planning-list"]) assert.match(diagramsApp(action).error, /Invalid Diagrams action/);
sharedPolicy({ documentInvited: true, diagramsInvited: false });
assert.match(diagramsApp("account").error, /invite-only/);
const until = Date.now() + 86400000;
const sharedSession = (app, parent = "browser-one") => auth("auth-session", { email: sharedUser.toLowerCase(), app, parent, until });
assert.equal(sharedSession("checklist").email, sharedUser);
assert.match(sharedSession("inventory").error, /invite-only/);
assert.match(sharedSession("files").error, /Invalid/);
assert.match(auth("auth-session", { email: sharedUser, app: "checklist", until }).error, /Invalid/);
const firstBrowser = ["login", "checklist", "messaging"].map(app => [app, sharedSession(app).token]);
const secondBrowser = sharedSession("checklist", "browser-two").token;
const sharedAccount = (app, token) => call({ app, token, action: "account" });
for (const [app, token] of firstBrowser) assert.equal(sharedAccount(app, token).email, sharedUser);
assert.equal(auth("auth-access", { email: sharedUser }).appAccess.document, true);
assert.equal(auth("auth-access", { email: sharedUser }).appAccess.inventory, false);
assert.deepEqual(auth("auth-signout", { email: sharedUser, parent: "browser-one" }), {});
for (const [app, token] of firstBrowser) assert.match(sharedAccount(app, token).error, /Sign in/);
assert.equal(sharedAccount("checklist", secondBrowser).email, sharedUser);
// An event link gives Calendar to whoever signs in with it.
const partyHost = signIn("party-host@example.com", "cal").token;
const party = call({ app: "cal", token: partyHost, action: "calendar-save", value: { ...event, id: crypto.randomUUID(), title: "Party" } }).event;
const partyInvites = call({ app: "cal", token: partyHost, action: "calendar-invite-add", value: { eventId: party.id, email: "first-guest@example.com" } }).invites;
const partyGuest = "party-guest@example.com";
assert.equal(auth("auth-needs", { email: partyGuest }).needs.length, 0);
assert.equal(auth("auth-needs", { email: partyGuest, invite: partyInvites[0].id }).needs.join(), "calendar");
assert.equal(auth("auth-session", { email: partyGuest, app: "cal", parent: "browser", until }).email, partyGuest);
// Sites asks which levels a visitor holds. It works for people without an account, and doesn't make one.
const visitorLevels = email => auth("auth-visitor", { email });
assert.deepEqual(visitorLevels("no-account@example.com"), { blocked: false, levels: [] });
assert.equal(records.has(context.platformUserKey_("no-account@example.com")), false);
for (const [change, levels] of [[{ adminLevel: 0 }, []], [{ adminLevel: 3 }, [3]], [{ adminLevel: -2 }, [-2]], [{ adminLevel: -3, mix: [-4, -1] }, [-1, -4]]]) {
  sharedPolicy(change);
  assert.deepEqual(visitorLevels(sharedUser.toLowerCase()), { blocked: false, levels });
}
sharedPolicy({ deleted: true });
assert.deepEqual(visitorLevels(sharedUser).levels, []);
sharedPolicy({ deleted: undefined, adminLevel: 0, mix: undefined });
assert.match(call({ app: "login", action: "auth-visitor", value: {} }).error, /Sign in/);
// Every level has a name, including any specialty added later.
assert.ok(context.platformLevelList_().every(({ name }) => name));
sharedPolicy({ banned: true });
assert.deepEqual(visitorLevels(sharedUser), { blocked: true, levels: [] });
assert.match(sharedSession("checklist").error, /blocked/);
assert.match(auth("auth-needs", { email: sharedUser }).error, /blocked/);
sharedPolicy({ banned: false });
console.log("Passed: shared sign-in service requests, Google permissions per app, sign-out everywhere, and blocked accounts.");

// auth/test.mjs drives this backend from a browser.
module.exports = { context, records, authKey, cloud, storageCalls };
