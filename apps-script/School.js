// Each class is one record in the storage service (Storage.js) that holds its own work.
const SCHOOL_KINDS = ["homework", "reading", "quiz", "test", "project", "other"];
const SCHOOL_COLORS = ["green", "blue", "purple", "pink", "red", "orange", "gold", "gray"];
const SCHOOL_CLASS_LIMIT = 60000;
const SCHOOL_PERSON_LIMIT = 300000;
const SCHOOL_CACHE_SECONDS = 300;
const SCHOOL_FORMULA_LIMIT = 100;

function schoolPrefix_(email) {
  return "school." + emailDigest_(email.toLowerCase()).replace(/=+$/, "") + ".";
}

// The calculator's saved formulas are one record, apart from the classes.
function schoolFormulasKey_(email) {
  return "schoolcalc." + emailDigest_(email.toLowerCase()).replace(/=+$/, "");
}

function schoolBytes_(text) {
  return Utilities.newBlob(text).getBytes().length;
}

// Work is stored as a short list instead of named fields, to fit more of it in a class.
function schoolRead_(json) {
  const saved = JSON.parse(json);
  return { ...saved, work: saved.work.map(([id, kind, title, due, done, score, points, notes]) =>
    ({ id, kind: SCHOOL_KINDS[kind], title, due, done: done === 1, score, points, notes: notes || "" })) };
}

function schoolWrite_(item) {
  const json = JSON.stringify({ ...item, work: item.work.map(({ id, kind, title, due, done, score, points, notes }) => {
    const row = [id, SCHOOL_KINDS.indexOf(kind), title, due, done ? 1 : 0, score, points];
    return notes ? [...row, notes] : row;
  }) });
  if (schoolBytes_(json) > SCHOOL_CLASS_LIMIT) throw new Error("This class is full. Delete some of its older work, or add a second class.");
  return json;
}

function schoolRecords_(records) {
  return Object.values(records).map(schoolRead_).sort((a, b) => a.name.localeCompare(b.name));
}

// What other apps show from School. They load often, so this keeps a copy for a few minutes instead of
// asking the storage service each time. Saving in School clears the copy.
function schoolCached_(email) {
  const prefix = schoolPrefix_(email);
  const cache = CacheService.getScriptCache();
  const copy = cache.get(prefix);
  if (copy) return schoolRecords_(JSON.parse(copy));
  const records = cloudStore_().getProperties(prefix);
  // The cache holds up to 100 KB per person. Anyone with more just reads from the service.
  try { cache.put(prefix, JSON.stringify(records), SCHOOL_CACHE_SECONDS); } catch { /* It still works without a copy. */ }
  return schoolRecords_(records);
}

function schoolForget_(email) {
  CacheService.getScriptCache().remove(schoolPrefix_(email));
}

// Current classes for other apps, such as Focus. The caller checks that the person can use School.
// Without the storage service there are none, so the other app keeps working.
function schoolClasses_(store, email) {
  try { return schoolCached_(email).filter(item => !item.archived).map(({ id, name }) => ({ id, title: name })); }
  catch { return []; }
}

// Dated work from current classes, for Today, Calendar and Search. The caller checks access, and
// catches the error when the storage service can't be reached.
function schoolWork_(email) {
  return schoolCached_(email).filter(item => !item.archived).flatMap(item => item.work.map(work =>
    ({ id: work.id, classId: item.id, className: item.name, color: item.color, kind: work.kind,
      title: work.title, due: work.due, done: work.done, notes: work.notes })));
}

function schoolNumber_(value, message) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100000) throw new Error(message);
  return Math.round(value * 100) / 100;
}

function schoolWorkItem_(value) {
  if (!value || typeof value.id !== "string" || !/^[a-z0-9]{10}$/.test(value.id)) throw new Error("Invalid assignment ID.");
  if (!SCHOOL_KINDS.includes(value.kind)) throw new Error("Choose a type of work.");
  if (value.due && !scheduleDate_(value.due)) throw new Error("Choose a valid due date.");
  const score = schoolNumber_(value.score, "Enter a valid score.");
  const points = schoolNumber_(value.points, "Enter valid points.");
  if (score !== null && !points) throw new Error("Enter how many points the work is out of.");
  return { id: value.id, kind: value.kind, title: scheduleText_(value.title, 160), due: value.due || "", done: value.done === true,
    score, points, notes: schoolText_(value.notes, 300, "Notes") };
}

function schoolText_(value, limit, name) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > limit) throw new Error(name + " can be up to " + limit + " characters.");
  return text;
}

function schoolClassItem_(value, current) {
  const days = value.days || [];
  if (!Array.isArray(days) || new Set(days).size !== days.length || !days.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) {
    throw new Error("Choose valid class days.");
  }
  const time = item => item === "" || item === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(item);
  if (!time(value.start) || !time(value.end) || (value.end && !value.start) || (value.end && value.end <= value.start)) {
    throw new Error("Choose a class end time after its start time.");
  }
  if (!SCHOOL_COLORS.includes(value.color)) throw new Error("Choose a color.");
  const weights = {};
  for (const kind of SCHOOL_KINDS) {
    const weight = schoolNumber_(value.weights?.[kind], "Enter weights from 0 to 100.");
    if (weight > 100) throw new Error("Enter weights from 0 to 100.");
    if (weight) weights[kind] = weight;
  }
  return { id: value.id, name: scheduleText_(value.name, 80), teacher: schoolText_(value.teacher, 80, "Teacher"),
    room: schoolText_(value.room, 80, "Room"), term: schoolText_(value.term, 40, "Term"), color: value.color,
    days: [...days].sort(), start: value.start || "", end: value.end || "", weights,
    archived: value.archived === true, revision: Utilities.getUuid(), work: current?.work || [] };
}

function schoolFormulas_(claims, action, value) {
  const cloud = cloudStore_();
  const key = schoolFormulasKey_(claims.email);
  const read = () => JSON.parse(cloud.getProperty(key) || "[]");
  if (action === "school-formulas") return { formulas: read() };
  if (!scheduleId_(value.id)) throw new Error("Choose a formula.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let formulas = read();
    if (action === "school-formula-save") {
      if (value.classId && !scheduleId_(value.classId)) throw new Error("Choose a class.");
      const item = { id: value.id, name: scheduleText_(value.name, 80), text: scheduleText_(value.text, 200),
        note: schoolText_(value.note, 200, "Notes"), classId: value.classId || "" };
      const index = formulas.findIndex(formula => formula.id === item.id);
      if (index >= 0) formulas[index] = item;
      else {
        if (formulas.length >= SCHOOL_FORMULA_LIMIT) throw new Error("You can save up to " + SCHOOL_FORMULA_LIMIT + " formulas. Delete one to make room.");
        formulas.push(item);
      }
    } else if (action === "school-formula-delete") formulas = formulas.filter(formula => formula.id !== value.id);
    else throw new Error("Unknown School action.");
    if (formulas.length) cloud.setProperty(key, JSON.stringify(formulas));
    else cloud.deleteProperty(key);
    return { formulas };
  } finally {
    lock.releaseLock();
  }
}

function schoolRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("School is unavailable.");
  checklistSession_(claims, action);
  value = value || {};
  if (action.startsWith("school-formula")) return schoolFormulas_(claims, action, value);
  const store = PropertiesService.getScriptProperties();
  const cloud = cloudStore_();
  const prefix = schoolPrefix_(claims.email);
  const today = planningDay_();
  if (action === "school-list") return { classes: schoolRecords_(cloud.getProperties(prefix)), today };
  if (action === "school-due") {
    if (!scheduleDate_(value.to)) throw new Error("Choose a valid date.");
    return { work: schoolWork_(claims.email)
      .filter(item => !item.done && item.due && item.due <= value.to)
      .map(({ notes, ...item }) => item).sort((a, b) => a.due.localeCompare(b.due)), today };
  }
  if (action === "school-tasks") {
    if (!platformCanUse_(claims.email, "checklist", claims)) return { tasks: [] };
    return { tasks: readChecklist_(store, checklistKey_(claims.email)).filter(task => !task.done)
      .map(({ id, title, due }) => ({ id, title, due: due || "" })) };
  }
  if (!scheduleId_(value.classId)) throw new Error("Choose a class.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = cloud.getProperties(prefix);
    const read = id => records[prefix + id] ? schoolRead_(records[prefix + id]) : null;
    // Saves every change at once, so work never ends up in two places or in none.
    const save = items => {
      const updates = Object.fromEntries(items.map(item => [prefix + item.id, schoolWrite_(item)]));
      const size = values => Object.values(values).reduce((sum, json) => sum + schoolBytes_(json), 0);
      const total = size({ ...records, ...updates });
      // Someone over the limit can still make things smaller.
      if (total > SCHOOL_PERSON_LIMIT && total > size(records)) {
        throw new Error("School is full. Delete a class you no longer need to make room.");
      }
      cloud.setProperties(updates);
      schoolForget_(claims.email);
      return { classes: items };
    };
    const item = read(value.classId);
    if (action === "school-class-save") {
      if ((item?.revision || null) !== (value.revision || null)) {
        // The same new class sent again after a lost reply.
        if (item && !value.revision) return { classes: [item] };
        throw new Error("This class changed. Refresh before editing.");
      }
      return save([schoolClassItem_({ ...value, id: value.classId }, item)]);
    }
    if (action === "school-class-delete") {
      if (item && item.revision !== value.revision) throw new Error("This class changed. Refresh before deleting it.");
      if (item) cloud.deleteProperty(prefix + item.id);
      schoolForget_(claims.email);
      return { deleted: value.classId };
    }
    if (!item) throw new Error("This class is unavailable.");
    if (action === "school-work-save") {
      if (!Array.isArray(value.work) || !value.work.length || value.work.length > 60) throw new Error("Add between 1 and 60 assignments at a time.");
      const incoming = value.work.map(schoolWorkItem_);
      if (new Set(incoming.map(work => work.id)).size !== incoming.length) throw new Error("Invalid assignment ID.");
      for (const work of incoming) {
        const index = item.work.findIndex(existing => existing.id === work.id);
        if (index < 0) item.work.push(work);
        else item.work[index] = work;
      }
      const changed = [item];
      if (value.fromClass && value.fromClass !== item.id) {
        const from = scheduleId_(value.fromClass) && read(value.fromClass);
        if (from) {
          from.work = from.work.filter(work => !incoming.some(moved => moved.id === work.id));
          changed.push(from);
        }
      }
      return save(changed);
    }
    if (action === "school-work-done" || action === "school-work-delete") {
      const index = item.work.findIndex(work => work.id === value.id);
      if (action === "school-work-delete") {
        if (index < 0) return { classes: [item] };
        item.work.splice(index, 1);
        return save([item]);
      }
      if (index < 0) throw new Error("This assignment was removed. Refresh to see the latest list.");
      if (typeof value.done !== "boolean") throw new Error("Choose an assignment.");
      item.work[index].done = value.done;
      return save([item]);
    }
    if (action === "school-import") {
      // Moves Checklist tasks here, so nobody has to keep the same work in two apps.
      platformAccess_(claims.email, "checklist", claims);
      if (!SCHOOL_KINDS.includes(value.kind)) throw new Error("Choose a type of work.");
      if (!Array.isArray(value.tasks) || !value.tasks.length || value.tasks.length > 60) throw new Error("Choose between 1 and 60 tasks.");
      const key = checklistKey_(claims.email);
      const checklist = readChecklistRecord_(store, key);
      const moving = checklist.tasks.filter(task => value.tasks.includes(task.id));
      if (!moving.length) throw new Error("Those tasks are no longer in Checklist.");
      for (const task of moving) {
        // The ID comes from the task, so moving it again after an interruption can't add it twice.
        const id = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, task.id)
          .slice(0, 5).map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
        item.work = item.work.filter(work => work.id !== id);
        item.work.push(schoolWorkItem_({ id, kind: value.kind, title: task.title, due: task.due, done: task.done }));
      }
      checklist.tasks = checklist.tasks.filter(task => !moving.includes(task));
      // Saved here first: if the second step fails, the tasks are still in Checklist to move again.
      const saved = save([item]);
      store.setProperty(key, JSON.stringify(checklist));
      return saved;
    }
    throw new Error("Unknown School action.");
  } finally {
    lock.releaseLock();
  }
}
