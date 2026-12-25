"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const viewer = byId("viewer");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const slots = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
const query = new URLSearchParams(location.search);
const shopping = cmShopping.mount(byId("shopping"), say);
let week = /^\d{4}-\d{2}-\d{2}$/.test(query.get("week") || "") ? cmCalendar.week(query.get("week")) : "";
let model, submit, before, spaces, saving = false;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, label) {
  const control = el("button", text);
  control.type = "button";
  control.onclick = handler;
  if (label) control.setAttribute("aria-label", label);
  return control;
}

function link(href, text) {
  const anchor = el("a", text);
  anchor.href = href;
  return anchor;
}

function say(...message) {
  status.replaceChildren(...message);
}

const lines = text => text.split("\n").map(line => line.trim()).filter(Boolean);
const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");
const byDay = (a, b) => a.day.localeCompare(b.day) ||
  Object.keys(slots).indexOf(a.slot) - Object.keys(slots).indexOf(b.slot) || a.title.localeCompare(b.title);
const mealsIn = from => model.meals.filter(meal => meal.day >= from && meal.day <= cmCalendar.shift(from, 6)).sort(byDay);
const recipeFor = meal => model.recipes.find(recipe => recipe.id === meal.recipeId);

// Amounts at the start of an ingredient, such as "1 1/2 cups", "½ onion" or "2-3 cloves".
// Others, such as "2% milk" and "1/2-inch slices", stay as they are.
const marks = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8 };
const amount = "\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d*\\s?[" + Object.keys(marks).join("") + "]|\\d*\\.\\d+|\\d+";
const amounts = new RegExp("^(" + amount + ")(?:(\\s*(?:-|–|to)\\s*)(" + amount + "))?(?=\\s|[a-z]|$)", "i");

function readAmount(text) {
  return text.replace(/[^\d\s./]/g, mark => " " + marks[mark]).trim().split(/\s+/).reduce((sum, part) => {
    const [top, bottom = 1] = part.split("/").map(Number);
    return sum + top / bottom;
  }, 0);
}

function writeAmount(value) {
  if (value >= 10) return String(Math.round(value * 10) / 10);
  const whole = Math.floor(value + .02);
  const rest = value - whole;
  if (Math.abs(rest) <= .02) return String(whole);
  for (const [top, bottom] of [[1, 8], [1, 4], [1, 3], [3, 8], [1, 2], [5, 8], [2, 3], [3, 4], [7, 8]]) {
    if (Math.abs(rest - top / bottom) <= .02) return (whole ? whole + " " : "") + top + "/" + bottom;
  }
  return String(Math.round(value * 100) / 100);
}

function scale(ingredient, factor) {
  if (factor === 1) return ingredient;
  return ingredient.replace(amounts, (whole, first, between, last) => {
    const values = [first, last].filter(Boolean).map(readAmount);
    if (!values.every(value => value > 0 && Number.isFinite(value))) return whole;
    return values.map(value => writeAmount(value * factor)).join(between);
  }).slice(0, 100);
}

const scaled = (recipe, servings) => recipe.ingredients.map(item => scale(item, servings / recipe.servings));

function add(label, control, name, attributes = {}) {
  const holder = el("label", label);
  Object.assign(control, { name }, attributes);
  holder.append(control);
  fields.append(holder);
  return control;
}

const field = (name, label, type, value, attributes) => add(label, el("input"), name, { type, value, ...attributes });
const area = (name, label, value, attributes) => add(label, el("textarea"), name, { value, ...attributes });

function choose(name, label, choices, value) {
  const control = add(label, el("select"), name);
  for (const [key, title] of choices) control.add(new Option(title, key));
  control.value = value;
  return control;
}

const answers = () => JSON.stringify([...new FormData(form)]);

function show(title, save, build, handler) {
  if (saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-save").textContent = save;
  byId("editor-status").textContent = "";
  fields.replaceChildren();
  build();
  submit = handler;
  before = answers();
  viewer.close();
  editor.showModal();
  fields.querySelector("input, select, textarea")?.focus();
}

function closeEditor() {
  if (saving || (answers() !== before && !confirm("Close without saving?"))) return false;
  editor.close();
  return true;
}

function readIngredients(text) {
  const items = lines(text);
  const long = items.find(item => item.length > 100);
  if (long) throw new Error("Use up to 100 characters for each ingredient. This one is longer: " + long.slice(0, 40) + "…");
  if (items.length > 40) throw new Error("Use up to 40 ingredients.");
  return items;
}

function editRecipe(recipe) {
  const id = recipe?.id || crypto.randomUUID();
  show(recipe ? "Edit recipe" : "Add recipe", "Save", () => {
    field("title", "Name", "text", recipe?.title || "", { required: true, maxLength: 120 });
    field("servings", "Servings", "number", recipe?.servings || cmLayout.setting("servings"), { required: true, min: 1, max: 100 });
    field("minutes", "Total time in minutes (optional)", "number", recipe?.minutes || "", { min: 0, max: 10000 });
    area("ingredients", "Ingredients, one per line", recipe?.ingredients.join("\n") || "",
      { required: true, rows: 8, placeholder: "2 cups flour\n1 tsp salt" });
    area("steps", "Steps, one per line", recipe?.steps || "", { rows: 8, maxLength: 4000 });
    field("tags", "Tags, separated by commas (optional)", "text", recipe?.tags.join(", ") || "", { placeholder: "Dinner, Quick" });
    field("source", "Link to the original (optional)", "url", recipe?.source || "", { maxLength: 300 });
  }, async value => {
    const saved = await cmSession.request("recipes-save", { id, title: value.title, servings: Number(value.servings),
      minutes: Number(value.minutes), ingredients: readIngredients(value.ingredients), steps: value.steps,
      tags: value.tags.split(",").map(tag => tag.trim()).filter(Boolean), source: value.source,
      favorite: recipe?.favorite === true, revision: recipe?.revision });
    return () => {
      say("Saved " + saved.recipe.title + ".");
      if (recipe) viewRecipe(saved.recipe);
    };
  });
}

function editMeal(meal, day, recipe, servings) {
  const id = meal?.id || crypto.randomUUID();
  show(meal ? "Edit meal" : "Plan a meal", "Save", () => {
    const sorted = [...model.recipes].sort((a, b) => a.title.localeCompare(b.title));
    const picker = choose("recipeId", "Recipe", [["", "No recipe"], ...sorted.map(item => [item.id, item.title])],
      (meal ? recipeFor(meal) : recipe)?.id || "");
    const title = field("title", "Meal", "text", meal?.title || "", { required: true, maxLength: 120 });
    field("day", "Day", "date", meal?.day || day, { required: true });
    choose("slot", "Time of day", [["", "Any time"], ...Object.entries(slots)], meal ? meal.slot || "" : cmLayout.setting("slot"));
    const count = field("servings", "Servings", "number", meal?.servings || servings || "", { min: 1, max: 100 });
    const ingredients = area("ingredients", "Ingredients, one per line (optional)", meal?.ingredients.join("\n") || "", { rows: 6 });
    const chosen = () => model.recipes.find(item => item.id === picker.value);
    // Changing the servings adjusts the recipe's own amounts, unless the list was edited by hand.
    let filled = chosen() && scaled(chosen(), Number(count.value) || chosen().servings).join("\n");
    const fill = () => {
      const item = chosen();
      if (!item || !(Number(count.value) > 0)) return;
      filled = ingredients.value = scaled(item, Number(count.value)).join("\n");
    };
    picker.onchange = () => {
      count.parentElement.hidden = !chosen();
      if (!chosen()) return;
      title.value = chosen().title;
      count.value = chosen().servings;
      fill();
    };
    count.oninput = () => { if (ingredients.value === filled) fill(); };
    count.parentElement.hidden = !chosen();
    if (!meal && recipe) {
      title.value = recipe.title;
      fill();
    }
  }, async value => {
    // Without the recipes, the form can't show the one this meal uses, so keep it.
    const kept = model.unavailable && meal?.recipeId;
    await cmSession.request("everyday-save", { id, type: "meal", title: value.title, day: value.day, slot: value.slot,
      recipeId: kept || value.recipeId, servings: kept ? meal.servings : value.recipeId ? Number(value.servings) : 0,
      ingredients: readIngredients(value.ingredients), revision: meal?.revision });
    week = cmCalendar.week(value.day);
    return () => say("Planned " + value.title + " for " + cmCalendar.format(value.day, { weekday: "long", month: "short", day: "numeric" }) + ".");
  });
}

// Sends ingredients to the shopping list. Planned meals can go to a Group Space's shared groceries instead.
function shop(groups) {
  const all = groups.filter(group => group.ingredients.length)
    .map(group => ({ ...group, entryId: crypto.randomUUID(), ids: group.ingredients.map(() => crypto.randomUUID()) }));
  if (!all.length) return say("There are no ingredients to add.");
  show("Add to shopping list", "Add", () => {
    if (all.every(group => group.meal)) {
      const place = choose("place", "Send to", [["", "My shopping list"]], "");
      place.parentElement.hidden = true;
      spaces.then(list => {
        if (!place.isConnected || !list.length) return;
        for (const space of list) place.add(new Option(space.title + " (shared groceries)", space.id));
        place.parentElement.hidden = false;
      });
    }
    for (const [index, group] of all.entries()) {
      const set = el("fieldset");
      set.append(el("legend", group.title));
      for (const [at, ingredient] of group.ingredients.entries()) {
        const label = el("label", undefined, "recipes-check");
        const check = el("input");
        Object.assign(check, { type: "checkbox", name: "pick", value: index + "." + at, checked: true });
        label.append(check, ingredient);
        set.append(label);
      }
      fields.append(set);
    }
  }, async value => {
    const picks = new FormData(form).getAll("pick").map(pick => pick.split(".").map(Number));
    if (!picks.length) throw new Error("Select at least one ingredient.");
    if (!value.place) {
      if (picks.length > 100) throw new Error("Add up to 100 ingredients at a time. Clear some first.");
      await cmSession.request("shopping-add", { items: picks.map(([index, at]) => ({ id: all[index].ids[at], title: all[index].ingredients[at] })) });
      return () => say("Added " + plural(picks.length, "item") + " to your shopping list.");
    }
    for (const [index, group] of all.entries()) {
      const ingredients = picks.filter(([other]) => other === index).map(([, at]) => group.ingredients[at]);
      if (ingredients.length) await cmSession.request("everyday-groceries", { id: group.meal.id, entryId: group.entryId, spaceId: value.place, ingredients });
    }
    const space = (await spaces).find(item => item.id === value.place);
    return () => say("Ingredients added. ", link("https://login.charlesmaus.com/?" + new URLSearchParams({ space: space.id }) + "#spaces",
      "Open " + space.title + " groceries"));
  });
}

const shopMeal = meal => ({ meal, title: meal.title, ingredients: meal.ingredients });

async function run(control, work) {
  if (saving) return;
  control.disabled = saving = true;
  try { await work(); }
  catch (error) {
    viewer.close();
    say(error.message);
  } finally { control.disabled = saving = false; }
}

function openViewer(title, ...content) {
  const heading = el("h2", title);
  heading.id = "viewer-heading";
  // Focus starts here, so a long recipe opens at the top.
  heading.tabIndex = -1;
  heading.autofocus = true;
  viewer.replaceChildren(heading, ...content);
  if (!viewer.open) viewer.showModal();
  viewer.scrollTop = 0;
}

function actions(...controls) {
  const bar = el("div", undefined, "recipes-actions");
  bar.append(...controls, button("Close", () => viewer.close()));
  return bar;
}

function viewRecipe(recipe, servings = recipe.servings) {
  const list = el("ul");
  const count = el("strong");
  count.setAttribute("aria-live", "polite");
  const step = change => {
    servings = Math.min(100, Math.max(1, servings + change));
    count.textContent = plural(servings, "serving");
    list.replaceChildren(...scaled(recipe, servings).map(item => el("li", item)));
  };
  step(0);
  const stepper = el("div", undefined, "week-nav");
  stepper.append(button("−", () => step(-1), "Fewer servings"), count, button("+", () => step(1), "More servings"));
  const meta = el("p", [recipe.minutes && time(recipe.minutes), recipe.tags.join(", ")].filter(Boolean).join(" · "));
  if (recipe.source) {
    const source = link(recipe.source, "Original recipe");
    Object.assign(source, { target: "_blank", rel: "noopener noreferrer" });
    meta.append(meta.textContent ? " · " : "", source);
  }
  const steps = el("ol");
  // The list adds numbers, so leave out any that were pasted in.
  steps.append(...lines(recipe.steps).map(text => el("li", text.replace(/^(?:step\s*)?\d+[.):]\s+/i, ""))));
  const remove = button("Delete", () => {
    if (!confirm("Delete " + recipe.title + "? Meals you already planned stay in the plan.")) return;
    run(remove, async () => {
      await cmSession.request("recipes-delete", { id: recipe.id, revision: recipe.revision });
      await refresh();
      viewer.close();
      say("Deleted " + recipe.title + ".");
    });
  });
  openViewer(recipe.title, ...(meta.textContent ? [meta] : []), stepper, el("h3", "Ingredients"), list,
    ...(steps.children.length ? [el("h3", "Steps"), steps] : []),
    actions(button("Add to meal plan", () => editMeal(null, week > model.today ? week : model.today, recipe, servings)),
      button("Add to shopping list", () => shop([{ title: recipe.title, ingredients: scaled(recipe, servings) }])),
      button("Edit", () => editRecipe(recipe)), remove));
}

function viewMeal(meal) {
  const recipe = recipeFor(meal);
  const list = el("ul");
  list.append(...meal.ingredients.map(item => el("li", item)));
  const remove = button("Remove from plan", () => run(remove, async () => {
    await cmSession.request("everyday-delete", { id: meal.id });
    await refresh();
    viewer.close();
    say("Removed " + meal.title + " from the plan.");
  }));
  const controls = [button("Edit", () => editMeal(meal)), remove];
  if (meal.ingredients.length) controls.unshift(button("Add to shopping list", () => shop([shopMeal(meal)])));
  if (recipe) controls.unshift(button("Open recipe", () => viewRecipe(recipe, meal.servings || recipe.servings)));
  openViewer(meal.title, el("p", [cmCalendar.format(meal.day, { weekday: "long", month: "long", day: "numeric" }),
    slots[meal.slot], meal.servings && plural(meal.servings, "serving")].filter(Boolean).join(" · ")),
    ...(meal.ingredients.length ? [el("h3", "Ingredients"), list] : []), actions(...controls));
}

function time(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && hours + " hr", minutes % 60 && minutes % 60 + " min"].filter(Boolean).join(" ");
}

function renderPlan() {
  byId("week-title").textContent = cmCalendar.short(week) + " – " + cmCalendar.short(cmCalendar.shift(week, 6));
  byId("week-now").hidden = week === cmCalendar.week(model.today);
  const meals = mealsIn(week);
  byId("shop-week").disabled = !toShop().some(meal => meal.ingredients.length);
  byId("days").replaceChildren(...Array.from({ length: 7 }, (_, index) => {
    const day = cmCalendar.shift(week, index);
    const box = el("div", undefined, "day");
    box.classList.toggle("today", day === model.today);
    box.classList.toggle("past", day < model.today);
    const list = el("ul");
    list.append(...meals.filter(meal => meal.day === day).map(meal => {
      const row = el("li");
      const open = button("", () => viewMeal(meal));
      if (slots[meal.slot]) open.append(el("small", slots[meal.slot]));
      open.append(el("span", meal.title));
      row.append(open);
      return row;
    }));
    const name = cmCalendar.format(day, { weekday: "long" });
    const heading = el("h3", cmCalendar.format(day, { weekday: "short" }) + " " + Number(day.slice(8)));
    if (day === model.today) heading.setAttribute("aria-label", "Today, " + name);
    box.append(heading, list, button("+", () => editMeal(null, day), "Plan a meal for " + name));
    return box;
  }));
}

function renderRecipes() {
  const tag = byId("tag");
  const tags = [...new Set(model.recipes.flatMap(recipe => recipe.tags))].sort((a, b) => a.localeCompare(b));
  const chosen = tags.includes(tag.value) ? tag.value : "";
  tag.replaceChildren(new Option("All tags", ""), ...tags.map(name => new Option(name, name)));
  tag.value = chosen;
  tag.hidden = !tags.length;
  const words = byId("search").value.toLowerCase().split(/\s+/).filter(Boolean);
  const quickest = cmLayout.setting("order") === "time";
  const found = model.recipes.filter(recipe => (!chosen || recipe.tags.includes(chosen)) &&
    (!byId("favorites").checked || recipe.favorite) &&
    words.every(word => [recipe.title, ...recipe.tags, ...recipe.ingredients].join("\n").toLowerCase().includes(word)))
    // Recipes without a time go last.
    .sort((a, b) => (quickest ? (a.minutes || Infinity) - (b.minutes || Infinity) || 0 : 0) || a.title.localeCompare(b.title));
  byId("recipe-list").replaceChildren(...found.map(recipe => {
    const row = el("li");
    const open = button("", () => viewRecipe(recipe));
    open.className = "recipe-open";
    open.append(el("strong", recipe.title), el("small", [recipe.minutes && time(recipe.minutes),
      plural(recipe.servings, "serving"), ...recipe.tags].filter(Boolean).join(" · ")));
    const star = button(recipe.favorite ? "★" : "☆", () => run(star, async () => {
      await cmSession.request("recipes-save", { ...recipe, favorite: !recipe.favorite });
      await refresh();
    }), "Favorite " + recipe.title);
    star.className = "recipe-star";
    star.setAttribute("aria-pressed", String(recipe.favorite));
    row.append(open, star);
    return row;
  }));
  if (!found.length) byId("recipe-list").append(el("li", model.unavailable || (model.recipes.length ? "No recipes match." : "No recipes yet. Add your first one.")));
  byId("add-recipe").disabled = Boolean(model.unavailable);
}

async function refresh() {
  model = await cmSession.request("recipes-list");
  week ||= cmCalendar.week(model.today);
  renderPlan();
  renderRecipes();
  shopping.show(model.shopping);
}

form.onsubmit = async event => {
  event.preventDefault();
  if (saving) return;
  const save = byId("editor-save");
  save.disabled = saving = true;
  const feedback = byId("editor-status");
  feedback.textContent = "Saving…";
  try {
    const done = await submit(Object.fromEntries(new FormData(form)));
    await refresh();
    editor.close();
    done();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    save.disabled = saving = false;
  }
};
editor.addEventListener("cancel", event => {
  event.preventDefault();
  closeEditor();
});
byId("cancel").onclick = closeEditor;

const move = days => () => { week = days ? cmCalendar.shift(week, days) : cmCalendar.week(model.today); renderPlan(); };
byId("week-back").onclick = move(-7);
byId("week-next").onclick = move(7);
byId("week-now").onclick = move(0);
// Partway through a week, the days that have passed don't need shopping.
const toShop = () => mealsIn(week).filter(meal => meal.day >= model.today || cmCalendar.shift(week, 6) < model.today);
byId("shop-week").onclick = () => shop(toShop().map(shopMeal));
byId("add-recipe").onclick = () => editRecipe();
for (const id of ["search", "tag", "favorites"]) byId(id).addEventListener("input", renderRecipes);

byId("sign-in").onclick = () => cmSession.start().catch(error => say(error.message));
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    say("Recipes & Meals is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  byId("sign-out").hidden = false;
  say("Loading…");
  spaces = cmSession.request("spaces-list").then(result => result.spaces).catch(() => []);
  await refresh();
  say();
  byId("workspace").hidden = false;
  cmLayout.follow("order", renderRecipes);
  const meal = model.meals.find(item => item.id === query.get("meal"));
  const recipe = model.recipes.find(item => item.id === query.get("recipe"));
  if (meal) {
    week = cmCalendar.week(meal.day);
    renderPlan();
    viewMeal(meal);
  } else if (recipe) viewRecipe(recipe);
}).catch(error => {
  say(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
