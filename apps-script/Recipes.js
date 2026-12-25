// Recipes & Meals at recipes.charlesmaus.com. Planned meals are the "meal" records in Everyday.js,
// which Home & Errands shows too. Both apps also share the personal shopping list.
// Script Properties hold about 500 KB for all of CM Apps, so recipes stop growing well before that.
const RECIPE_PERSON_LIMIT = 80000;
const RECIPE_STORAGE_LIMIT = 400000;
const RECIPE_INGREDIENTS = 40;
const SHOPPING_LIMIT = 100;

function recipePrefix_(email) {
  return "recipes." + emailDigest_(email.toLowerCase()) + ".";
}

function shoppingKey_(email) {
  return "shopping." + emailDigest_(email.toLowerCase());
}

function recipeIngredients_(value) {
  if (!Array.isArray(value) || value.length > RECIPE_INGREDIENTS) throw new Error("Use up to " + RECIPE_INGREDIENTS + " ingredients.");
  return value.map(name => scheduleText_(name, 100));
}

function recipeServings_(value) {
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new Error("Choose from 1 to 100 servings.");
  return value;
}

function recipeItem_(value) {
  const { minutes, tags } = value;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10000) throw new Error("Enter the time in whole minutes.");
  if (!Array.isArray(tags) || tags.length > 5) throw new Error("Use up to 5 tags.");
  if (typeof value.steps !== "string" || value.steps.length > 4000) throw new Error("Use up to 4000 characters for the steps.");
  const source = calendarText_(value.source || "", 300);
  if (source && !/^https?:\/\/[^\s\\]+$/i.test(source)) throw new Error("Use a full web address, such as https://example.com.");
  return { id: value.id, title: scheduleText_(value.title, 120), servings: recipeServings_(value.servings), minutes,
    tags: [...new Set(tags.map(tag => scheduleText_(tag, 30)))], ingredients: recipeIngredients_(value.ingredients),
    steps: value.steps.trim(), source, favorite: value.favorite === true, revision: Utilities.getUuid() };
}

function recipeRequest_(claims, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Recipes is unavailable.");
  checklistSession_(claims, action);
  const { email } = claims;
  const store = PropertiesService.getScriptProperties();
  const prefix = recipePrefix_(email);
  if (action === "recipes-list") {
    const records = Object.entries(store.getProperties());
    const read = start => records.filter(([key]) => key.startsWith(start)).map(([, json]) => JSON.parse(json));
    return { recipes: read(prefix), meals: read(everydayPrefix_(email)).filter(item => item.type === "meal"),
      shopping: shoppingRead_(store, email), today: planningDay_() };
  }
  if (!["recipes-save", "recipes-delete"].includes(action)) throw new Error("Invalid Recipes action.");
  if (!scheduleId_(value.id)) throw new Error("Choose a recipe.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = prefix + value.id;
    const current = JSON.parse(store.getProperty(key) || "null");
    if ((current?.revision || null) !== (value.revision || null)) {
      throw new Error("This recipe changed. Refresh the page and try again.");
    }
    if (action === "recipes-delete") {
      store.deleteProperty(key);
      return {};
    }
    const recipe = recipeItem_(value);
    const growth = JSON.stringify(recipe).length - JSON.stringify(current || "").length;
    if (growth > 0) {
      const records = Object.entries(store.getProperties());
      const size = list => list.reduce((sum, [name, json]) => sum + name.length + json.length, growth);
      if (size(records.filter(([name]) => name.startsWith(prefix))) > RECIPE_PERSON_LIMIT) {
        throw new Error("Your recipes have used all their space. Delete or shorten one to save this.");
      }
      if (size(records) > RECIPE_STORAGE_LIMIT) throw new Error("CM Apps is almost out of storage, so recipes can't grow right now.");
    }
    planningWrite_(store, key, recipe);
    return { recipe };
  } finally {
    lock.releaseLock();
  }
}

function shoppingRead_(store, email) {
  return JSON.parse(store.getProperty(shoppingKey_(email)) || "[]");
}

// The caller has checked access to Recipes & Meals or Home & Errands.
function shoppingRequest_(claims, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("The shopping list is unavailable.");
  checklistSession_(claims, action);
  const store = PropertiesService.getScriptProperties();
  if (action === "shopping-list") return { shopping: shoppingRead_(store, claims.email) };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let items = shoppingRead_(store, claims.email);
    if (action === "shopping-add") {
      if (!Array.isArray(value.items) || !value.items.length || value.items.some(item => !scheduleId_(item?.id))) {
        throw new Error("Choose at least one item.");
      }
      // Sending the same items again after a lost reply doesn't add them twice.
      const added = value.items.filter(({ id }) => !items.some(item => item.id === id))
        .map(({ id, title }) => ({ id, title: scheduleText_(title, 100), done: false }));
      items.push(...added);
      if (items.length > SHOPPING_LIMIT) throw new Error("The shopping list holds up to " + SHOPPING_LIMIT + " items. Clear some first.");
    } else {
      if (!Array.isArray(value.ids)) throw new Error("Choose at least one item.");
      if (action === "shopping-check") {
        if (typeof value.done !== "boolean") throw new Error("Choose whether the item is done.");
        for (const item of items) if (value.ids.includes(item.id)) item.done = value.done;
      } else if (action === "shopping-remove") {
        items = items.filter(item => !value.ids.includes(item.id));
      } else throw new Error("Invalid shopping list action.");
    }
    const json = JSON.stringify(items);
    if (Utilities.newBlob(json).getBytes().length > 8500) throw new Error("The shopping list is full. Clear some items first.");
    store.setProperty(shoppingKey_(claims.email), json);
    return { shopping: items };
  } finally {
    lock.releaseLock();
  }
}
