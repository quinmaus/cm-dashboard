const EVERYDAY_TYPES = ["bill", "goal", "spending", "meal", "maintenance", "errand"];

// The apps that show each type. Planned meals are in both Home & Errands and Recipes & Meals.
function everydayApps_(type) {
  if (["bill", "goal", "spending", "payment", "contribution"].includes(type)) return ["money"];
  return type === "meal" ? ["home", "recipes"] : ["home"];
}

function everydayPrefix_(email) {
  return "everyday." + emailDigest_(email.toLowerCase()) + ".";
}

function everydayCents_(amount) {
  if (!Number.isInteger(amount) || amount <= 0 || amount > 10000000000) throw new Error("Enter a valid amount in US dollars.");
  return amount;
}

function everydayDate_(day) {
  if (!scheduleDate_(day)) throw new Error("Choose a valid date.");
  return day;
}

function everydayNextBill_(day, frequency, anchor) {
  if (frequency === "weekly") return planningShift_(day, 7);
  const shifted = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  shifted.setUTCMonth(shifted.getUTCMonth() + (frequency === "yearly" ? 12 : 1));
  const month = shifted.toISOString().slice(0, 7);
  shifted.setUTCMonth(shifted.getUTCMonth() + 1, 0);
  return month + "-" + String(Math.min(anchor, shifted.getUTCDate())).padStart(2, "0");
}

function everydayItem_(input, current, email, store) {
  const { id, type } = input;
  if (!EVERYDAY_TYPES.includes(type) || (current && current.type !== type)) throw new Error("Choose a valid item type.");
  const item = { id, type, title: scheduleText_(input.title, 120), revision: Utilities.getUuid() };
  if (type === "bill") {
    if (!["once", "weekly", "monthly", "yearly"].includes(input.frequency)) throw new Error("Choose a billing frequency.");
    if (!Number.isInteger(input.lead) || input.lead < 0 || input.lead > 30) throw new Error("Choose a reminder lead time from 0 to 30 days.");
    const day = everydayDate_(input.day);
    return { ...item, day, lead: input.lead, frequency: input.frequency, amount: everydayCents_(input.amount),
      anchor: current?.day === day ? current.anchor : Number(day.slice(8)), done: current?.done === true };
  }
  if (type === "goal") return { ...item, amount: everydayCents_(input.amount), day: input.day ? everydayDate_(input.day) : "" };
  if (type === "spending") return { ...item, amount: everydayCents_(input.amount), day: everydayDate_(input.day),
    category: scheduleText_(input.category, 60) };
  if (type === "meal") {
    // Home & Errands doesn't send the last three, so an edit there keeps them.
    const { slot = "", recipeId = "", servings = 0 } = { ...current, ...input };
    if (!["", "breakfast", "lunch", "dinner", "snack"].includes(slot)) throw new Error("Choose a meal of the day.");
    if (recipeId && !scheduleId_(recipeId)) throw new Error("Choose a valid recipe.");
    return { ...item, day: everydayDate_(input.day), ingredients: recipeIngredients_(input.ingredients), slot, recipeId,
      servings: servings ? recipeServings_(servings) : 0 };
  }
  const link = input.taskId ? planningLink_(store, email, { kind: "task", id: input.taskId }) : undefined;
  if (type === "errand") {
    if (!["Normal", "High", "Low"].includes(input.priority)) throw new Error("Choose a priority.");
    return { ...item, day: everydayDate_(input.day), place: calendarText_(input.place || "", 100),
      priority: input.priority, link, done: current?.done === true };
  }
  if (!["fixed", "completion"].includes(input.mode) ||
      !Number.isInteger(input.every) || input.every < 1 || input.every > 3650) throw new Error("Choose an interval from 1 to 3650 days.");
  return { ...item, day: everydayDate_(input.day), mode: input.mode, every: input.every, link,
    purchase: input.purchase ? everydayDate_(input.purchase) : "",
    warranty: input.warranty ? everydayDate_(input.warranty) : "",
    reference: calendarText_(input.reference || "", 120) };
}

// only: "money", "home" or "recipes" when the request comes from that app, which sees only its own records.
function everydayRequest_(claims, action, value = {}, only) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Money and Home are unavailable.");
  checklistSession_(claims, action);
  const store = PropertiesService.getScriptProperties();
  const prefix = everydayPrefix_(claims.email);
  const settingsKey = "money-preferences." + emailDigest_(claims.email.toLowerCase());
  if (action === "everyday-preferences") {
    platformAccess_(claims.email, "money", claims);
    if (typeof value.showBillTitles !== "boolean") throw new Error("Choose how to display bill reminders.");
    deviceSave_(store, settingsKey, JSON.stringify({ showBillTitles: value.showBillTitles }), '{"showBillTitles":false}');
    return { showBillTitles: value.showBillTitles };
  }
  if (action === "everyday-list") {
    const access = {
      money: (!only || only === "money") && platformCanUse_(claims.email, "money", claims),
      home: (!only || only === "home") && platformCanUse_(claims.email, "home", claims),
      recipes: (!only || only === "recipes") && platformCanUse_(claims.email, "recipes", claims)
    };
    if (only) platformAccess_(claims.email, only, claims);
    else if (!Object.values(access).some(Boolean)) platformAccess_(claims.email, "money", claims);
    const records = Object.entries(store.getProperties()).filter(([key]) => key.startsWith(prefix))
      .map(([, json]) => JSON.parse(json)).filter(item => item.type !== "grocery-transfer" && everydayApps_(item.type).some(app => access[app]));
    const preferences = access.money ? JSON.parse(deviceRead_(store, settingsKey) || '{"showBillTitles":false}') : {};
    return { items: records, preferences, recipes: access.recipes, today: planningDay_(), tasks: access.home && platformCanUse_(claims.email, "checklist", claims)
      ? readChecklist_(store, checklistKey_(claims.email)) : [] };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!scheduleId_(value.id)) throw new Error("Choose a valid item.");
    const key = prefix + value.id;
    const item = JSON.parse(store.getProperty(key) || "null");
    const apps = everydayApps_(item?.type || value.type);
    if (only && !apps.includes(only)) throw new Error("This item is unavailable.");
    platformAccess_(claims.email, only || apps.find(app => platformCanUse_(claims.email, app, claims)) || apps[0], claims);
    if (action === "everyday-save") {
      if ((item?.revision || null) !== (value.revision || null)) {
        if (item && !value.revision && item.type === value.type) return { item };
        throw new Error("This item changed. Refresh before editing.");
      }
      const updated = everydayItem_(value, item, claims.email, store);
      planningWrite_(store, key, updated);
      return { item: updated };
    }
    if (!item) throw new Error("This item is unavailable.");
    if (action === "everyday-delete" && item.type === "meal") {
      store.deleteProperty(key);
      return {};
    }
    if (action === "everyday-groceries" && item.type === "meal") {
      platformAccess_(claims.email, "spaces", claims);
      const space = spaceGet_(store, value.spaceId);
      spaceRequire_(space, claims.email);
      if (!scheduleId_(value.entryId)) throw new Error("Invalid grocery transfer ID.");
      const receipt = prefix + value.entryId;
      const existing = JSON.parse(store.getProperty(receipt) || "null");
      if (existing?.type === "grocery-transfer" && existing.spaceId === space.id && existing.parentId === item.id) {
        return { space: spaceSummary_(space) };
      }
      if (existing) throw new Error("That entry ID is already in use.");
      if (!Array.isArray(value.ingredients) || !value.ingredients.length ||
          value.ingredients.some(ingredient => !item.ingredients.includes(ingredient))) throw new Error("Select ingredients from this meal.");
      groceryAdd_(space, value.ingredients.map(title => ({ title, category: "Meals", quantity: "" })));
      store.setProperties({ [SPACE_PREFIX + space.id]: planningSerialize_(space),
        [receipt]: JSON.stringify({ type: "grocery-transfer", spaceId: space.id, parentId: item.id }) });
      return { space: spaceSummary_(space) };
    }
    if (!scheduleId_(value.entryId)) throw new Error("Invalid entry ID.");
    const entryKey = prefix + value.entryId;
    const previous = JSON.parse(store.getProperty(entryKey) || "null");
    if (previous?.parentId === item.id && previous.action === action) return { item };
    if (previous) throw new Error("That entry ID is already in use.");
    let entry;
    const today = planningDay_();
    if (action === "everyday-pay" && item.type === "bill") {
      if (item.done || everydayDate_(value.occurrence) !== item.day) throw new Error("This bill has changed. Reload to see the next occurrence.");
      entry = { type: "payment", title: item.title, day: everydayDate_(value.day),
        due: item.day, estimate: item.amount, amount: everydayCents_(value.amount) };
      if (item.frequency === "once") item.done = true;
      else item.day = everydayNextBill_(item.day, item.frequency, item.anchor);
    } else if (action === "everyday-contribute" && item.type === "goal") {
      entry = { type: "contribution", title: item.title, day: everydayDate_(value.day), amount: everydayCents_(value.amount) };
    } else if (action === "everyday-complete" && ["errand", "maintenance"].includes(item.type)) {
      if (item.done || value.occurrence !== item.day) throw new Error("This item has changed. Reload before completing it.");
      entry = { type: "completion", title: item.title, day: today, due: item.day };
      if (item.type === "errand") item.done = true;
      else item.day = planningShift_(item.mode === "fixed" ? item.day : today, item.every);
    } else throw new Error("Unknown action for this item.");
    item.revision = Utilities.getUuid();
    store.setProperties({ [key]: planningSerialize_(item),
      [entryKey]: planningSerialize_({ ...entry, id: value.entryId, parentId: item.id, action }) });
    return { item };
  } finally {
    lock.releaseLock();
  }
}

function groceryAdd_(space, additions) {
  if (!Array.isArray(space.groceries)) space.groceries = [];
  for (const addition of additions) {
    const title = scheduleText_(addition.title, 100);
    if (space.groceries.some(item => (addition.id && addition.id === item.id) ||
        (!item.done && item.title.toLowerCase() === title.toLowerCase()))) continue;
    space.groceries.push({ id: addition.id || Utilities.getUuid(), title,
      category: scheduleText_(addition.category, 40), quantity: calendarText_(addition.quantity || "", 40), done: false });
  }
}
