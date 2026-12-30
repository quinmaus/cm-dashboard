// Resume builder at resume.charlesmaus.com. A person's details are one record in the shared storage service, and each
// resume is another that says how to show them: its design, the order of the sections and what to leave out.
// Under the 60 KB that one request can hold in doPost. Keep it the same as in resume-pages/resume.js.
const RESUME_DETAILS_LIMIT = 55000;
const RESUME_LIMIT = 30;
const RESUME_ENTRY_LIMIT = 40;
// Keep these the same as in resume-pages/designs.js and resume.js.
const RESUME_ENTRIES = ["experience", "education", "projects", "activities", "awards", "certificates", "custom"];
const RESUME_LISTS = ["skills", "languages", "interests"];
const RESUME_CHOICES = {
  design: ["classic", "modern", "sidebar", "banner", "timeline", "minimal"],
  color: ["green", "teal", "blue", "navy", "purple", "burgundy", "rust", "gray"],
  size: ["small", "medium", "large"],
  paper: ["letter", "a4"]
};

function resumePrefix_(email) {
  return "resume." + emailDigest_(email.toLowerCase()) + ".";
}

function resumeText_(value, limit) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > limit) throw new Error("Something you typed is too long.");
  return value.trim();
}

function resumeDetails_(value) {
  const contact = value.contact || {};
  const details = { contact: { name: resumeText_(contact.name, 80), headline: resumeText_(contact.headline, 120), email: resumeText_(contact.email, 120),
    phone: resumeText_(contact.phone, 40), place: resumeText_(contact.place, 80), links: resumeText_(contact.links, 600) },
  summary: resumeText_(value.summary, 1500), customTitle: resumeText_(value.customTitle, 40) };
  for (const section of RESUME_LISTS) details[section] = resumeText_(value[section], 1500);
  const ids = new Set();
  for (const section of RESUME_ENTRIES) {
    const entries = value[section] || [];
    if (!Array.isArray(entries)) throw new Error("Something in your details isn't valid.");
    if (entries.length > RESUME_ENTRY_LIMIT) throw new Error("Each section can have up to " + RESUME_ENTRY_LIMIT + " entries.");
    details[section] = entries.map(entry => {
      if (!scheduleId_(entry?.id) || ids.has(entry.id)) throw new Error("Something in your details isn't valid.");
      ids.add(entry.id);
      return { id: entry.id, title: resumeText_(entry.title, 120), org: resumeText_(entry.org, 120), place: resumeText_(entry.place, 80),
        start: resumeText_(entry.start, 30), end: resumeText_(entry.end, 30), notes: resumeText_(entry.notes, 3000) };
    });
  }
  return details;
}

function resumeOptions_(value) {
  const sections = [...RESUME_ENTRIES, ...RESUME_LISTS];
  const resume = { id: value.id, name: scheduleText_(value.name, 60) };
  for (const [name, choices] of Object.entries(RESUME_CHOICES)) {
    if (!choices.includes(value[name])) throw new Error("Choose a design from the list.");
    resume[name] = value[name];
  }
  resume.fit = value.fit === true;
  resume.headline = resumeText_(value.headline, 120);
  resume.summary = resumeText_(value.summary, 1500);
  const order = value.order || [];
  const hidden = value.hidden || [];
  if (!Array.isArray(order) || new Set(order).size !== order.length || !order.every(id => sections.includes(id)) ||
      !Array.isArray(hidden) || hidden.length > 300 || !hidden.every(id => id === "summary" || sections.includes(id) || scheduleId_(id))) {
    throw new Error("Something in this resume isn't valid.");
  }
  resume.order = order;
  resume.hidden = [...new Set(hidden)];
  return resume;
}

function resumeRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Resume builder is unavailable.");
  checklistSession_(claims, action);
  platformAccess_(claims.email, "resume", claims);
  value = value || {};
  const prefix = resumePrefix_(claims.email);
  const cloud = cloudStore_();
  if (action === "resume-get") {
    const records = cloud.getProperties(prefix);
    return { details: JSON.parse(records[prefix + "details"] || "null"),
      resumes: Object.entries(records).filter(([key]) => key.startsWith(prefix + "r.")).map(([, json]) => JSON.parse(json))
        .sort((a, b) => a.created - b.created) };
  }
  if (!["resume-details-save", "resume-save", "resume-delete"].includes(action)) throw new Error("Invalid Resume builder action.");
  const forDetails = action === "resume-details-save";
  if (!forDetails && !scheduleId_(value.id)) throw new Error("Choose a valid resume.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = prefix + (forDetails ? "details" : "r." + value.id);
    const records = cloud.getProperties(prefix);
    const saved = JSON.parse(records[key] || "null");
    const changed = () => new Error("This changed on another device. Reload the page to get the newest version.");
    const stale = (saved?.revision || null) !== (value.revision || null);
    if (action === "resume-delete") {
      if (saved && stale) throw changed();
      if (saved) cloud.deleteProperty(key);
      return {};
    }
    const next = forDetails ? resumeDetails_(value) : resumeOptions_(value);
    if (!forDetails) next.created = saved?.created || Date.now();
    if (stale) {
      // Trying again after a lost answer is safe.
      if (saved && JSON.stringify({ ...next, revision: saved.revision }) === records[key]) return { revision: saved.revision };
      throw changed();
    }
    if (!forDetails && !saved && Object.keys(records).filter(name => name.startsWith(prefix + "r.")).length >= RESUME_LIMIT) {
      throw new Error("You can keep up to " + RESUME_LIMIT + " resumes. Delete one to make room.");
    }
    next.revision = Utilities.getUuid();
    const json = JSON.stringify(next);
    if (forDetails && json.length > RESUME_DETAILS_LIMIT) throw new Error("Your details are too long to save. Shorten or delete some.");
    cloud.setProperty(key, json);
    return { revision: next.revision };
  } finally {
    lock.releaseLock();
  }
}
