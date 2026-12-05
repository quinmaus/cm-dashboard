const vm = require("node:vm"), fs = require("node:fs"), crypto = require("node:crypto"), assert = require("node:assert/strict");
const records = new Map();
const legacy = new Map([["checklist.v1", '[{"id":"a","title":"Existing task","done":false}]']]);
const properties = map => ({ getProperty: key => map.get(key), setProperty: (key, value) => map.set(key, value) });
const context = vm.createContext({
  PropertiesService: { getScriptProperties: () => properties(records), getUserProperties: () => properties(legacy) },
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
for (const file of ["ChecklistStore.js", "Sessions.js"]) {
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
const other = context.signSession_({ email: "other@example.com", app: "checklist", expires: Date.now() + 60000 });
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
console.log("Passed: anonymous denial, signature tampering, expiry, browser binding, app isolation, task migration, and account isolation.");
