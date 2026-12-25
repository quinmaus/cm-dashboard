// Focus, the study timer at focus.charlesmaus.com. The running timer is saved here, so it carries on
// when the page closes or the person moves to another device.
// Every app shares one small property store, so each person keeps recent sessions and running totals only.
const FOCUS_SESSION_LIMIT = 60;
const FOCUS_TARGET_LIMIT = 20;
const FOCUS_DAY_LIMIT = 60;
const FOCUS_BYTES = 6000;
const FOCUS_MAX_MINUTES = 240;

function focusKey_(email) {
  return "focus." + emailDigest_(email.toLowerCase());
}

function focusDay_(time) {
  return Utilities.formatDate(new Date(time), "America/Denver", "yyyy-MM-dd");
}

// What time can count toward. Each source is an app this person can use.
function focusSources_(store, claims) {
  const email = claims.email;
  const sources = [];
  // School is a separate app, so Focus also works without it.
  if (typeof schoolClasses_ === "function" && platformCanUse_(email, "school", claims)) {
    sources.push(...schoolClasses_(store, email).map(({ id, title }) => ({ kind: "class", id, title })));
  }
  if (platformCanUse_(email, "checklist", claims)) {
    sources.push(...readChecklist_(store, checklistKey_(email)).filter(task => !task.done)
      .map(({ id, title }) => ({ kind: "task", id, title })));
  }
  return sources;
}

// Returns the index of the saved target, adding it when it's new.
function focusTarget_(store, claims, state, value) {
  let target;
  if (value === undefined || value === null) target = { kind: "other", id: "", title: "Other" };
  else if (value.kind === "other") {
    const title = scheduleText_(value.title, 80);
    target = { kind: "other", id: title.toLowerCase(), title };
  } else {
    target = state.targets.find(item => item.kind === value.kind && item.id === value.id);
    const current = focusSources_(store, claims).find(item => item.kind === value.kind && item.id === value.id);
    if (!target && !current) throw new Error("This class or task is no longer available. Choose another.");
    if (current) target = { ...current, title: current.title.slice(0, 80) };
  }
  const saved = state.targets.find(item => item.kind === target.kind && item.id === target.id);
  if (saved) {
    saved.title = target.title;
    return saved.key;
  }
  const key = state.nextTarget++;
  state.targets.push({ key, ...target, minutes: 0 });
  return key;
}

function focusCount_(state, session, sign) {
  const target = state.targets.find(item => item.key === session.target);
  if (target) target.minutes = Math.max(0, target.minutes + sign * session.minutes);
  const minutes = (state.days[session.day] || 0) + sign * session.minutes;
  if (minutes > 0) state.days[session.day] = minutes;
  else delete state.days[session.day];
}

function focusLog_(state, session) {
  if (state.sessions.some(item => item.id === session.id)) return;
  state.sessions.push(session);
  state.sessions.sort((first, second) => second.day.localeCompare(first.day) || (second.start || 0) - (first.start || 0));
  focusCount_(state, session, 1);
}

const focusElapsed_ = (timer, now) => (timer.pausedAt || now) - timer.start - timer.paused;

// Ends the timer and logs the time spent, unless it was a break or under a minute.
function focusEnd_(state, now) {
  const timer = state.timer;
  const minutes = Math.min(timer.minutes, Math.floor(focusElapsed_(timer, now) / 60000));
  state.timer = null;
  if (timer.rest) return { rest: true, minutes };
  if (minutes < 1) return { minutes: 0 };
  focusLog_(state, { id: timer.id, day: focusDay_(timer.start), start: timer.start, minutes, target: timer.target });
  return { minutes, title: state.targets.find(item => item.key === timer.target)?.title };
}

// Removes the oldest details first. Day and class totals keep counting the sessions that are removed.
function focusSave_(store, key, state) {
  const days = Object.keys(state.days).sort();
  for (const day of days.slice(0, Math.max(0, days.length - FOCUS_DAY_LIMIT))) delete state.days[day];
  state.sessions = state.sessions.slice(0, FOCUS_SESSION_LIMIT);
  const fits = () => Utilities.newBlob(JSON.stringify(state)).getBytes().length <= FOCUS_BYTES;
  const used = target => state.timer?.target === target.key || state.sessions.some(session => session.target === target.key);
  for (;;) {
    if (state.targets.length > FOCUS_TARGET_LIMIT || !fits()) {
      const spare = state.targets.findIndex(target => !used(target));
      if (spare >= 0) state.targets.splice(spare, 1);
      else if (state.sessions.length) state.sessions.pop();
      else break;
    } else break;
  }
  store.setProperty(key, JSON.stringify(state));
}

function focusRequest_(claims, action, value) {
  value = value || {};
  const store = PropertiesService.getScriptProperties();
  const key = focusKey_(claims.email);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(claims.email, "focus", claims);
    const now = Date.now();
    const today = focusDay_(now);
    const before = store.getProperty(key);
    const state = JSON.parse(before || '{"goal":60,"timer":null,"nextTarget":1,"targets":[],"sessions":[],"days":{}}');
    const minutes = () => {
      if (!Number.isInteger(value.minutes) || value.minutes < 1 || value.minutes > FOCUS_MAX_MINUTES) {
        throw new Error("Enter 1 to " + FOCUS_MAX_MINUTES + " minutes.");
      }
      return value.minutes;
    };
    let ended;
    // A timer that ran out while every page was closed is logged the next time one opens.
    if (state.timer && !state.timer.pausedAt && focusElapsed_(state.timer, now) >= state.timer.minutes * 60000) {
      ended = { ...focusEnd_(state, now), complete: true };
    }
    if (action === "focus-start") {
      if (!scheduleId_(value.id)) throw new Error("Try starting the timer again.");
      if (state.timer && state.timer.id !== value.id) throw new Error("A timer is already running. Reload to see it.");
      if (!state.timer) {
        const length = minutes();
        const rest = value.rest === true;
        state.timer = { id: value.id, minutes: length, start: now, paused: 0,
          ...(rest ? { rest } : { target: focusTarget_(store, claims, state, value.target) }) };
      }
      ended = undefined;
    } else if (["focus-pause", "focus-resume", "focus-finish", "focus-cancel"].includes(action)) {
      // The timer may already have run out or been changed on another device. The reply shows how it is now.
      const timer = state.timer?.id === value.id ? state.timer : null;
      if (timer && action === "focus-pause") timer.pausedAt = timer.pausedAt || now;
      if (timer && action === "focus-resume" && timer.pausedAt) {
        timer.paused += now - timer.pausedAt;
        delete timer.pausedAt;
      }
      if (timer && action === "focus-finish") ended = focusEnd_(state, now);
      if (timer && action === "focus-cancel") state.timer = null;
    } else if (action === "focus-add") {
      if (!scheduleId_(value.id)) throw new Error("Try adding this time again.");
      if (!scheduleDate_(value.day) || value.day > today || value.day <= planningShift_(today, -FOCUS_DAY_LIMIT)) {
        throw new Error("Choose a day in the last " + FOCUS_DAY_LIMIT + " days.");
      }
      const length = minutes();
      focusLog_(state, { id: value.id, day: value.day, minutes: length, target: focusTarget_(store, claims, state, value.target) });
    } else if (action === "focus-edit" || action === "focus-delete") {
      const session = state.sessions.find(item => item.id === value.id);
      if (!session) throw new Error("This session is no longer listed.");
      const length = action === "focus-edit" && minutes();
      const target = action === "focus-edit" ? focusTarget_(store, claims, state, value.target) : null;
      focusCount_(state, session, -1);
      if (action === "focus-edit") focusCount_(state, Object.assign(session, { minutes: length, target }), 1);
      else state.sessions = state.sessions.filter(item => item !== session);
    } else if (action === "focus-goal") {
      if (!Number.isInteger(value.goal) || value.goal < 5 || value.goal > 960) throw new Error("Enter a goal of 5 to 960 minutes.");
      state.goal = value.goal;
    } else if (action !== "focus-list") throw new Error("Invalid Focus action.");
    if (JSON.stringify(state) !== (before || "") && (before || action !== "focus-list")) focusSave_(store, key, state);
    return { ...state, sources: focusSources_(store, claims), now, today, ...(ended && { ended }) };
  } finally {
    lock.releaseLock();
  }
}
