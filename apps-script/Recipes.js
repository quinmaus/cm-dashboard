// Recipes & Meals at recipes.charlesmaus.com. Planned meals are the "meal" records in Everyday.js,
// which Home & Errands shows too. Both apps also share the personal shopping list.
// Recipes and shopping lists are in the shared storage service (Storage.js).
const RECIPE_LIMIT = 300;
const RECIPE_INGREDIENTS = 40;
const SHOPPING_LIMIT = 200;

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
  const store = cloudStore_();
  const prefix = recipePrefix_(email);
  if (action === "recipes-list") {
    const mealPrefix = everydayPrefix_(email);
    const meals = Object.entries(PropertiesService.getScriptProperties().getProperties())
      .filter(([key]) => key.startsWith(mealPrefix)).map(([, json]) => JSON.parse(json)).filter(item => item.type === "meal");
    const today = planningDay_();
    try {
      const { [shoppingKey_(email)]: shopping, ...recipes } = store.getProperties(prefix, shoppingKey_(email));
      return { recipes: Object.values(recipes).map(json => JSON.parse(json)), shopping: JSON.parse(shopping || "[]"), meals, today };
    } catch (error) {
      // The meal plan still works while the storage service is unavailable.
      return { recipes: [], shopping: null, unavailable: error.message, meals, today };
    }
  }
  if (!["recipes-save", "recipes-delete"].includes(action)) throw new Error("Invalid Recipes action.");
  if (!scheduleId_(value.id)) throw new Error("Choose a recipe.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = prefix + value.id;
    // A new recipe also needs a count of the others. Both come from one call.
    const saved = value.revision ? { [key]: store.getProperty(key) } : store.getProperties(prefix);
    const current = JSON.parse(saved[key] || "null");
    if ((current?.revision || null) !== (value.revision || null)) {
      throw new Error("This recipe changed. Refresh the page and try again.");
    }
    if (action === "recipes-delete") {
      store.deleteProperty(key);
      return {};
    }
    const recipe = recipeItem_(value);
    if (!current && Object.keys(saved).length >= RECIPE_LIMIT) {
      throw new Error("You can save up to " + RECIPE_LIMIT + " recipes. Delete one to add another.");
    }
    store.setProperty(key, JSON.stringify(recipe));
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
  const store = cloudStore_();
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
    } else if (action === "shopping-clear") items = items.filter(item => !item.done);
    else {
      if (!Array.isArray(value.ids)) throw new Error("Choose at least one item.");
      if (action === "shopping-check") {
        if (typeof value.done !== "boolean") throw new Error("Choose whether the item is done.");
        for (const item of items) if (value.ids.includes(item.id)) item.done = value.done;
      } else if (action === "shopping-remove") {
        items = items.filter(item => !value.ids.includes(item.id));
      } else throw new Error("Invalid shopping list action.");
    }
    store.setProperty(shoppingKey_(claims.email), JSON.stringify(items));
    return { shopping: items };
  } finally {
    lock.releaseLock();
  }
}
