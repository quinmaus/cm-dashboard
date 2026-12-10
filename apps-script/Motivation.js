function motivationRequest_(claims, action, value = {}) {
  const store = PropertiesService.getScriptProperties();
  const key = "motivation." + emailDigest_(claims.email.toLowerCase());
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(claims.email, "motivation", claims);
    const now = Date.now();
    const today = Utilities.formatDate(new Date(now), "America/Denver", "yyyy-MM-dd");
    const weekday = new Date(today + "T00:00:00Z").getUTCDay();
    const periods = { daily: today, weekly: planningShift_(today, -((weekday + 6) % 7)), monthly: today.slice(0, 7) };
    const state = JSON.parse(store.getProperty(key) || '{"goals":{"daily":20,"weekly":100,"monthly":400},"scores":{},"tasks":[]}');
    for (const task of state.tasks) {
      if (task.claim && task.claim.until <= now) delete task.claim;
    }
    for (const [period, date] of Object.entries(periods)) {
      if (state.scores[period]?.date !== date) state.scores[period] = { date, points: 0 };
    }
    const integer = (number, max) => Number.isInteger(number) && number >= 1 && number <= max;
    if (action === "motivation-goals") {
      for (const period of Object.keys(periods)) {
        if (!integer(value[period], 1000000)) throw new Error("Enter positive point goals up to 1,000,000.");
        state.goals[period] = value[period];
      }
    } else if (action === "motivation-create") {
      if (!scheduleId_(value.id) || !integer(value.points, 10000)) throw new Error("Enter a point value from 1 to 10,000.");
      const title = scheduleText_(value.title, 80);
      if (!state.tasks.some(task => task.id === value.id)) {
        if (state.tasks.length >= 12) throw new Error("You can keep up to 12 tasks at a time.");
        state.tasks.push({ id: value.id, title, points: value.points });
      }
    } else if (action !== "motivation-list") {
      const task = state.tasks.find(item => item.id === value.id);
      if (!task) throw new Error("This task is no longer available.");
      if (action === "motivation-claim") {
        if (task.claim || !integer(value.minutes, 10080)) throw new Error("Choose an available task and a duration of up to seven days.");
        task.claim = { id: Utilities.getUuid(), until: now + value.minutes * 60000 };
      } else if (action === "motivation-remove" && !task.claim) {
        state.tasks = state.tasks.filter(item => item !== task);
      } else if (["motivation-complete", "motivation-return"].includes(action)) {
        if (!task.claim || task.claim.id !== value.claimId) throw new Error("This claim expired or changed. Check the task store.");
        if (action === "motivation-complete") {
          for (const score of Object.values(state.scores)) score.points += task.points;
          state.tasks = state.tasks.filter(item => item !== task);
        } else delete task.claim;
      } else throw new Error("This action is unavailable.");
    }
    if (action !== "motivation-list") planningWrite_(store, key, state);
    return { ...state, now };
  } finally {
    lock.releaseLock();
  }
}
