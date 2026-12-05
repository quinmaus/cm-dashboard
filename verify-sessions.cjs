const vm = require("node:vm"), fs = require("node:fs"), crypto = require("node:crypto"), assert = require("node:assert/strict");
const records = new Map();
const cache = new Map();
const legacy = new Map([["checklist.v1", '[{"id":"a","title":"Existing task","done":false}]']]);
const properties = map => ({
  getProperty: key => map.get(key),
  setProperty: (key, value) => map.set(key, value),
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
for (const file of ["ChecklistStore.js", "ChecklistAdmin.js", "Messaging.js", "Sessions.js"]) {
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
assert.deepEqual(inbox(newRecipient.token, "messages-delete", message.id).messages, []);
assert.deepEqual(inbox(newRecipient.token, "signout"), {});
assert.match(inbox(newRecipient.token).error, /Sign in/);
console.log("Passed: authenticated messaging, delivery before first sign-in, shared inbox, rate limiting, isolation, deletion and sign-out.");
