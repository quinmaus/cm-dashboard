// Letters to file at letters.charlesmaus.com: important emails and papers, kept by topic, with reminders.
// Each letter is one record in the shared storage service, under one prefix per person. The words of a filed
// email are in a second record, so the list stays small. PDFs and photos are in the person's own Google Drive.
const LETTERS_LIMIT = 500;
const LETTERS_PERSON_LIMIT = 400000;
// Email words, for one email and for one person.
const LETTERS_TEXT_LIMIT = 50000;
const LETTERS_TEXT_PERSON_LIMIT = 2000000;
const LETTERS_FILES_LIMIT = 10;
// Today shows reminders this many days ahead.
const LETTERS_SOON_DAYS = 4;

function letterPrefix_(email) {
  return "letters." + emailDigest_(email.toLowerCase()) + ".";
}

function letterTextPrefix_(email) {
  return "lettertext." + emailDigest_(email.toLowerCase()) + ".";
}

function letterItems_(records) {
  return Object.values(records).map(json => JSON.parse(json))
    .sort((a, b) => b.day.localeCompare(a.day) || a.title.localeCompare(b.title));
}

const letterTopics_ = items => [...new Set(items.map(item => item.topic))].sort((a, b) => a.localeCompare(b));

// Money and money are the same topic. The way it was first written wins.
function letterTopic_(value, items) {
  const topic = scheduleText_(value, 40).replace(/\s+/g, " ");
  return letterTopics_(items).find(other => other.toLowerCase() === topic.toLowerCase()) || topic;
}

function letterFiles_(value = []) {
  if (!Array.isArray(value) || value.length > LETTERS_FILES_LIMIT) {
    throw new Error("One letter can have up to " + LETTERS_FILES_LIMIT + " files.");
  }
  return value.map(file => {
    if (typeof file?.id !== "string" || !/^[\w-]{5,150}$/.test(file.id) || typeof file.type !== "string" ||
        !/^[\w.+-]+\/[\w.+-]+$/.test(file.type) || file.type.length > 100) throw new Error("A file couldn’t be added. Try adding it again.");
    return { id: file.id, name: scheduleText_(file.name, 150), type: file.type };
  });
}

function letterReminder_(value) {
  if (!value) return undefined;
  if (!["", "monthly", "yearly"].includes(value.repeat || "")) throw new Error("Choose how often to be reminded.");
  const reminder = { day: everydayDate_(value.day) };
  const note = calendarText_(value.note || "", 100);
  if (note) reminder.note = note;
  if (value.repeat) reminder.repeat = value.repeat;
  return reminder;
}

// Whether this request repeats one that was already saved, so trying again after a lost answer is safe.
const letterSame_ = (saved, next) => Object.keys({ ...saved, ...next })
  .every(key => key === "revision" || JSON.stringify(saved[key]) === JSON.stringify(next[key]));

function letterRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Letters to file is unavailable.");
  checklistSession_(claims, action);
  platformAccess_(claims.email, "letters", claims);
  value = value || {};
  const prefix = letterPrefix_(claims.email), textPrefix = letterTextPrefix_(claims.email);
  const cloud = cloudStore_();
  const today = planningDay_();
  if (action === "letters-due") {
    const until = planningShift_(today, LETTERS_SOON_DAYS);
    return { today, items: letterItems_(cloud.getProperties(prefix)).filter(item => item.remind && item.remind.day <= until)
      .map(item => ({ id: item.id, title: item.title, note: item.remind.note || "", day: item.remind.day })) };
  }
  if (action === "letters-list") return { today, items: letterItems_(cloud.getProperties(prefix)) };
  if (action === "letters-topics") {
    // Email asks which topics there are, and whether the open email is already filed.
    const items = letterItems_(cloud.getProperties(prefix));
    const filed = value.mail ? items.find(item => item.mail === value.mail) : undefined;
    return { topics: letterTopics_(items), filed: filed && { id: filed.id, topic: filed.topic } };
  }
  if (action === "letters-search") {
    const query = scheduleText_(value.query, 100).toLowerCase();
    return { ids: Object.entries(cloud.getProperties(textPrefix)).filter(([, text]) => text.toLowerCase().includes(query))
      .map(([key]) => key.slice(textPrefix.length)) };
  }
  if (action === "letters-text") {
    if (!scheduleId_(value.id)) throw new Error("Choose a valid letter.");
    return { text: cloud.getProperty(textPrefix + value.id) || "" };
  }
  if (!["letters-save", "letters-done", "letters-topic", "letters-delete"].includes(action)) throw new Error("Invalid Letters to file action.");
  if (action !== "letters-topic" && !scheduleId_(value.id)) throw new Error("Choose a valid letter.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = cloud.getProperties(prefix);
    const items = letterItems_(records);
    const list = () => ({ today, items: letterItems_(records) });
    const write = (changed, text) => {
      const set = Object.fromEntries(changed.map(item => [prefix + item.id, JSON.stringify({ ...item, revision: Utilities.getUuid() })]));
      const size = all => Object.entries(all).reduce((sum, [key, json]) => sum + key.length + json.length, 0);
      if (size({ ...records, ...set }) > Math.max(LETTERS_PERSON_LIMIT, size(records))) {
        throw new Error("Letters to file is full. Delete letters you no longer need.");
      }
      cloud.update({ set: { ...set, ...text } });
      Object.assign(records, set);
      return list();
    };
    if (action === "letters-topic") {
      const from = scheduleText_(value.from, 40), topic = scheduleText_(value.to, 40).replace(/\s+/g, " ");
      const others = items.filter(item => item.topic !== from);
      const next = letterTopic_(topic, others);
      const moved = items.filter(item => item.topic === from && item.topic !== next);
      return moved.length ? write(moved.map(item => ({ ...item, topic: next }))) : list();
    }
    const item = JSON.parse(records[prefix + value.id] || "null");
    const stale = (item?.revision || null) !== (value.revision || null);
    const changed = () => new Error("This changed on another device. Reload the page, then try again.");
    if (action === "letters-delete") {
      if (!item) return list();
      if (stale) throw changed();
      cloud.update({ remove: [prefix + item.id, textPrefix + item.id] });
      delete records[prefix + item.id];
      return list();
    }
    if (action === "letters-done") {
      if (!item || stale) throw changed();
      const { remind, ...rest } = item;
      if (!remind) return list();
      if (!remind.repeat) return write([rest]);
      // The day of the month it started on, so one for the 31st goes back to the 31st after a short month.
      const anchor = remind.anchor || Number(remind.day.slice(8));
      let day = remind.day;
      do { day = everydayNextBill_(day, remind.repeat, anchor); } while (day <= today);
      return write([{ ...rest, remind: { ...remind, day, anchor } }]);
    }
    const next = { id: value.id, title: scheduleText_(value.title, 120), topic: letterTopic_(value.topic, items.filter(other => other.id !== value.id)),
      from: calendarText_(value.from || "", 120), day: everydayDate_(value.day), notes: calendarText_(value.notes || "", 1000),
      files: letterFiles_(value.files) };
    const remind = letterReminder_(value.remind);
    if (remind) {
      if (item?.remind?.anchor && item.remind.day === remind.day && item.remind.repeat === remind.repeat) remind.anchor = item.remind.anchor;
      next.remind = remind;
    }
    // What came from the email itself stays as it was filed.
    let text = "";
    if (item) {
      for (const key of ["mail", "words", "cut"]) if (item[key]) next[key] = item[key];
    } else if (value.mail) {
      if (typeof value.mail !== "string" || !/^[a-f0-9]{8,32}$/i.test(value.mail)) throw new Error("Choose a valid email.");
      text = calendarText_(value.text || "", LETTERS_TEXT_LIMIT);
      next.mail = value.mail;
      if (text) next.words = text.length;
      if (value.cut === true) next.cut = true;
    }
    const result = answer => claims.app === "email" ? { saved: true } : answer;
    if (stale) {
      if (item && letterSame_(item, next)) return result(list());
      throw changed();
    }
    if (!item) {
      if (items.length >= LETTERS_LIMIT) throw new Error("You can keep up to " + LETTERS_LIMIT + " letters. Delete one to make room.");
      if (next.mail && items.some(other => other.mail === next.mail)) throw new Error("This email is already filed.");
      if (items.reduce((sum, other) => sum + (other.words || 0), text.length) > LETTERS_TEXT_PERSON_LIMIT) {
        throw new Error("There’s no room for more emails. Delete filed emails you no longer need.");
      }
    }
    return result(write([next], text && { [textPrefix + next.id]: text }));
  } finally {
    lock.releaseLock();
  }
}
