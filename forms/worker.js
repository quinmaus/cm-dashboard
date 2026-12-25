// Stores the forms and answers for forms.charlesmaus.com. Each form is one
// Durable Object, so spots and answer limits can't be oversold, and each
// account has a Library with the list of its forms.
import {DurableObject} from "cloudflare:workers";
import {Problem, answerKey, chosen, cleanAnswers, cleanForm, grade, publicForm, retire} from "./model.js";

const DAY = 86400000;
const FORM_LIMIT = 100;
const ANSWER_LIMIT = 5000;
const BYTES_LIMIT = 20000000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem("This form isn’t available.");
  return value;
};
const formFor = (env, id) => env.FORMS.get(env.FORMS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "forms", ...body}), signal: AbortSignal.timeout(wait)});
  if (!response.ok) throw Error("Session API returned " + response.status);
  return response.json();
}

// Apps Script confirms who a session belongs to. Remembered for a minute, so saving stays quick.
const accounts = new Map();
async function account(env, token, phone) {
  if (typeof token !== "string" || token.length > 4096) throw new Problem("Sign in again.");
  const key = phone + token, saved = accounts.get(key);
  if (saved?.until > Date.now()) return saved.email;
  const result = await sessionApi(env, {action: "account", token, phone});
  if (result.error || !result.email || !result.grant) throw new Problem(result.error || "Sign in again.", {turnedOff: result.turnedOff});
  const email = result.email.toLowerCase();
  await libraryFor(env, email).seen(result.grant);
  if (accounts.size > 500) accounts.clear();
  accounts.set(key, {email, until: Date.now() + 60000});
  return email;
}

const owned = {
  list: (env, email) => libraryFor(env, email).list(email),
  async save(env, email, value) {
    const id = uuid(value.id), library = libraryFor(env, email);
    const form = cleanForm(value.form);
    if (!await library.add(id)) throw new Problem("You can keep up to " + FORM_LIMIT + " forms. Delete one first.");
    return formFor(env, id).save(id, email, value.revision ?? null, form, value.open === true);
  },
  async delete(env, email, value) {
    const id = uuid(value.id);
    const result = await formFor(env, id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(id);
    return result;
  },
  get: (env, email, value) => formFor(env, value.id).get(email),
  results: (env, email, value) => formFor(env, value.id).results(email),
  remove: (env, email, value) => formFor(env, value.id).remove(email, value.answer),
  clear: (env, email, value) => formFor(env, value.id).clear(email),
  sheet: (env, email, value) => formFor(env, value.id).sheet(email, value.sheet)
};

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Forms", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      if (raw.length > 200000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      if (action === "read") result = await formFor(env, value.id).read(value.key, phone === true);
      else if (action === "submit") {
        result = await formFor(env, value.id).submit(uuid(value.key), value.answers, phone === true, request.headers.get("CF-Connecting-IP"));
      } else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
      else throw new Problem("Invalid request.");
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Forms is unavailable right now. Try again in a minute."};
    }
    return Response.json(result, {headers});
  }
};

// Runs a method and returns its Problem instead of throwing it.
const caught = async run => {
  try { return await run(); }
  catch (error) {
    if (error instanceof Problem) return {problem: error.message, more: error.more};
    throw error;
  }
};

export class Form extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS answers (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, at INTEGER, size INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS picks (pick TEXT, answer INTEGER, PRIMARY KEY (pick, answer)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS picks_answer ON picks (answer)`);
  }
  // The saved form: {id, owner, revision, open, updated, form, retired, sheet}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This form isn’t available.");
    return saved;
  }
  count() { return this.sql.exec("SELECT COUNT(*) AS n FROM answers").one().n; }
  taken(except = 0) {
    return Object.fromEntries(this.sql.exec("SELECT pick, COUNT(*) AS n FROM picks WHERE answer<>? GROUP BY pick", except).toArray()
      .map(row => [row.pick, row.n]));
  }
  // Why people can't answer now, or nothing if they can.
  closed({form, open}, count) {
    if (!open) return "off";
    if (form.closes && Date.parse(form.closes) <= Date.now()) return "time";
    if (count >= Math.min(form.limit || ANSWER_LIMIT, ANSWER_LIMIT)) return "full";
    return "";
  }
  details(saved) {
    const count = this.count();
    return {id: saved.id, revision: saved.revision, open: saved.open, form: saved.form, sheet: saved.sheet || "",
      count, closed: this.closed(saved, count)};
  }

  get(email) { return caught(() => this.details(this.mine(email))); }
  save(id, email, revision, form, open) {
    return caught(() => {
      const before = this.kv.get("saved");
      if (before && before.owner !== email) throw new Problem("This form isn’t available.");
      if ((before?.revision ?? null) !== revision) {
        throw new Problem("This form changed somewhere else, or was deleted. Reload it before saving.");
      }
      if (open && !form.questions.length) throw new Problem("Add a question before you open the form.");
      this.setup();
      const saved = {...before, id, owner: email, revision: crypto.randomUUID(), open, updated: Date.now(), form,
        retired: before && this.count() ? retire(before.form, form, before.retired) : undefined};
      this.kv.put("saved", saved);
      return this.details(saved);
    });
  }
  async erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      await this.ctx.storage.deleteAll();
      return {};
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const count = this.count(), {form, updated} = saved;
    return {id: saved.id, title: form.title, kind: form.kind, updated, count, limit: form.limit, closes: form.closes, closed: this.closed(saved, count)};
  }
  results(email) {
    return caught(() => {
      const saved = this.mine(email);
      const answers = this.sql.exec("SELECT id, at, data FROM answers ORDER BY id").toArray().map(({id, at, data}) => {
        const values = JSON.parse(data);
        return {id, at, values, grade: grade(saved.form, values)};
      });
      return {...this.details(saved), retired: saved.retired || {questions: [], options: {}}, answers};
    });
  }
  remove(email, id) {
    return caught(() => {
      this.mine(email);
      if (!Number.isInteger(id)) throw new Problem("Choose an answer.");
      this.sql.exec("DELETE FROM answers WHERE id=?", id);
      this.sql.exec("DELETE FROM picks WHERE answer=?", id);
      return {};
    });
  }
  clear(email) {
    return caught(() => {
      const saved = this.mine(email);
      this.sql.exec("DELETE FROM answers");
      this.sql.exec("DELETE FROM picks");
      this.kv.put("saved", {...saved, retired: undefined});
      return {};
    });
  }
  sheet(email, sheet) {
    return caught(() => {
      const saved = this.mine(email);
      if (typeof sheet !== "string" || !/^[\w-]{0,200}$/.test(sheet)) throw new Problem("Invalid request.");
      this.kv.put("saved", {...saved, sheet});
      return {};
    });
  }

  // Forms being turned off, or the owner losing their access, also closes the form to the public.
  async available(phone) {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem("This form isn’t available. Check the link with the person who sent it.");
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
  }
  before(key) {
    const row = UUID.test(key || "") ? this.sql.exec("SELECT id, data FROM answers WHERE key=?", key).toArray()[0] : undefined;
    return row && {id: row.id, answers: JSON.parse(row.data)};
  }
  // What someone sees after sending their answers.
  receipt(form, answers) {
    const result = {sent: true, thanks: form.thanks, once: form.once};
    if (form.edit) result.answers = answers;
    if (form.kind === "quiz" && form.showScore) {
      const {points, total, marks} = grade(form, answers);
      result.score = {points, total, ...(form.showAnswers && {marks, key: answerKey(form)})};
      if (form.showAnswers) result.answers = answers;
    }
    return result;
  }
  read(key, phone) {
    return caught(async () => {
      await this.available(phone);
      const saved = this.kv.get("saved");
      if (!saved) throw new Problem("This form isn’t available.");
      const {form} = saved, before = this.before(key), closed = this.closed(saved, this.count());
      const receipt = before && this.receipt(form, before.answers);
      // A full form can still be changed by the people who answered it.
      const shut = closed && !(closed === "full" && before && form.edit);
      if (shut && !receipt?.score) return {closed, form: {title: form.title, closes: form.closes}, receipt};
      return {closed: shut ? closed : "", form: publicForm(form, this.taken(before?.id)), receipt};
    });
  }
  submit(key, input, phone, address) {
    return caught(async () => {
      await this.available(phone);
      // From here to the end nothing waits, so two people can't take the same last spot.
      const saved = this.kv.get("saved");
      if (!saved) throw new Problem("This form isn’t available.");
      this.pace(address);
      const {form} = saved, before = this.before(key), closed = this.closed(saved, this.count());
      // Sending twice, such as after a lost connection, keeps the first answer.
      if (before && !form.edit) return this.receipt(form, before.answers);
      if (closed && !(closed === "full" && before)) throw new Problem(closed === "full"
        ? "This form has all the answers it can take." : "This form is closed.", {closed});
      const answers = cleanAnswers(form, input, this.taken(before?.id));
      const data = JSON.stringify(answers);
      if (this.sql.exec("SELECT TOTAL(size) AS n FROM answers").one().n + data.length > BYTES_LIMIT) {
        throw new Problem("This form has all the answers it can take.");
      }
      let id = before?.id;
      if (id) {
        this.sql.exec("UPDATE answers SET at=?, size=?, data=? WHERE id=?", Date.now(), data.length, data, id);
        this.sql.exec("DELETE FROM picks WHERE answer=?", id);
      } else {
        id = this.sql.exec("INSERT INTO answers (key, at, size, data) VALUES (?,?,?,?) RETURNING id", key, Date.now(), data.length, data).one().id;
      }
      for (const pick of chosen(form, answers)) this.sql.exec("INSERT INTO picks VALUES (?,?)", pick, id);
      return this.receipt(form, answers);
    });
  }
  // Slows down floods from one place, with room for a class on the same network. Kept in memory only.
  pace(address = "") {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 150) throw new Problem("Too many answers are coming from your network. Try again in ten minutes.");
  }
}

export class Library extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.checks = new Map();
    this.setup();
  }
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Forms while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM forms").toArray().map(row => row.id); }
  async list(email) {
    const forms = await Promise.all(this.ids().map(id => formFor(this.env, id).summary(email)));
    return {forms: forms.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= FORM_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO forms VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM forms WHERE id=?", id); }

  // The reason people can't open this owner's forms, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // Answers matter more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "form-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its forms if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "form-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await formFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
