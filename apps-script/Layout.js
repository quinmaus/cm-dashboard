// The design that the owner or a layout manager publishes from the Layout manager in Administration. Every app reads it.
// Only changes from the original design are stored, so an empty object is the original design.
const LAYOUT_KEY = "platform.layout";
const LAYOUT_PREVIOUS_KEY = "platform.layout.previous";
// Phones have their own design, in its own property. Without one, phones use the computer design.
const LAYOUT_PHONE_KEY = "platform.layout.phone";
const LAYOUT_PHONE_PREVIOUS_KEY = "platform.layout.phone.previous";
// Script Properties hold at most 9 KB per value.
const LAYOUT_LIMIT = 8800;
const LAYOUT_LINKS = ["today", "cal", "checklist", "messaging", "schedule", "forms", "email", "motivation", "sites", "inventory", "checkout", "cars", "focus", "countdowns",
  "home", "recipes", "money", "planning", "meetings", "school", "flashcards", "projects", "games", "document", "spreadsheet", "presentation", "pdf", "photo", "video", "audio", "diagrams", "citations"];
const LAYOUT_PAGES = ["login", ...LAYOUT_LINKS.slice(1)];
const LAYOUT_FONTS = ["system", "humanist", "classic", "rounded", "serif", "oldstyle", "slab", "mono"];
const LAYOUT_CHOICES = { font: LAYOUT_FONTS, headings: LAYOUT_FONTS, size: ["small", "normal", "large", "larger"],
  corners: ["square", "slight", "normal", "round"], shadow: ["none", "normal", "strong"],
  width: ["narrow", "normal", "wide", "full"] };
// Menu sections: the two original ones, and any that are added in Layout manager.
const LAYOUT_SECTION = /^(suite|more|s[0-9]{1,3})$/;
const LAYOUT_SECTIONS_LIMIT = 12;
const LAYOUT_COLORS = ["accent", "page", "surface", "ink"];
// A design over the limit is stored with one capital letter for each of these setting names, by position.
// Capitals are safe, because no setting name has any. Add new ones at the end. A color or choice is also joined
// to its letter, as in "C#112233". Nothing else in a design is quoted like that where a setting name goes.
const LAYOUT_SHORT = ["light", "dark", ...LAYOUT_COLORS, ...Object.keys(LAYOUT_CHOICES), "look"];

function layoutRead_(store = PropertiesService.getScriptProperties()) {
  const phone = store.getProperty(LAYOUT_PHONE_KEY);
  return { ...layoutUnpack_(store.getProperty(LAYOUT_KEY) || "{}"), ...(phone && { phone: layoutUnpack_(phone) }) };
}

// JSON escapes quotes inside text, so these patterns only match setting names.
function layoutPack_(layout) {
  let text = JSON.stringify(layout);
  if (text.length > LAYOUT_LIMIT) {
    text = text.replace(/"([a-z]+)":/g, (match, name) =>
      LAYOUT_SHORT.includes(name) ? '"' + String.fromCharCode(65 + LAYOUT_SHORT.indexOf(name)) + '":' : match)
      .replace(/"([A-Z])":"(#[0-9a-f]{6}|[a-z]+)"(?=[,}])/g, '"$1$2"');
  }
  if (text.length > LAYOUT_LIMIT) throw new Error("This design has too many separate settings to save. Reset some apps to match every app.");
  return text;
}

function layoutUnpack_(text) {
  return JSON.parse(text.replace(/(?<=[{,])"([A-Z])(#[0-9a-f]{6}|[a-z]+)"(?=[,}])/g, '"$1":"$2"').replace(/"([A-Z])":/g, (match, letter) => '"' + LAYOUT_SHORT[letter.charCodeAt(0) - 65] + '":'));
}

function layoutList_(value, allowed) {
  if (!Array.isArray(value) || value.length > 60 || new Set(value).size !== value.length || !value.every(allowed)) {
    throw new Error("The layout has an invalid list.");
  }
  return value;
}

// Copies only known settings. The apps turn them into styles for everyone, so nothing else may pass.
function layoutObject_(value, readers) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("The layout is invalid.");
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(readers, key)) throw new Error("The layout has an unknown setting.");
    const read = readers[key](item);
    if (typeof read !== "object" || Array.isArray(read) || Object.keys(read).length) result[key] = read;
  }
  return result;
}

function layoutText_(limit, name = "Menu names") {
  return value => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text.length > limit) throw new Error(name + " must be 1 to " + limit + " characters.");
    return text;
  };
}

function layoutChoice_(choices) {
  return value => {
    if (!choices.includes(value)) throw new Error("The layout has an invalid choice.");
    return value;
  };
}

const layoutReaders_ = (keys, read) => Object.fromEntries(keys.map(key => [key, read]));

function layoutSections_(value) {
  if (!Array.isArray(value) || value.length > LAYOUT_SECTIONS_LIMIT) throw new Error("The menu can have up to " + LAYOUT_SECTIONS_LIMIT + " sections.");
  const sections = value.map(section => {
    const { id, name, items } = section || {};
    if (typeof id !== "string" || !LAYOUT_SECTION.test(id)) throw new Error("The layout has an invalid menu section.");
    return { id, name: layoutText_(30, "Section names")(name), items: layoutList_(items, item => LAYOUT_LINKS.includes(item)) };
  });
  // Each section has its own id, and an app is in one section at most.
  layoutList_(sections.map(({ id }) => id), () => true);
  layoutList_(sections.flatMap(({ items }) => items), () => true);
  return sections;
}

function layoutLook_(value) {
  const colors = item => layoutObject_(item, layoutReaders_(LAYOUT_COLORS, color => {
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/.test(color)) throw new Error("The layout has an invalid color.");
    return color;
  }));
  return layoutObject_(value, { light: colors, dark: colors,
    ...Object.fromEntries(Object.entries(LAYOUT_CHOICES).map(([key, choices]) => [key, layoutChoice_(choices)])) });
}

function layoutValidate_(value) {
  const block = id => typeof id === "string" && /^[a-z]{1,20}$/.test(id);
  return layoutObject_(value, {
    menu: menu => layoutObject_(menu, {
      // Sections are in the order too, by id.
      order: item => layoutList_(item, id => LAYOUT_LINKS.includes(id) || (typeof id === "string" && LAYOUT_SECTION.test(id))),
      sections: layoutSections_,
      hidden: item => layoutList_(item, id => id !== "today" && (id === "add" || LAYOUT_LINKS.includes(id))),
      // Designs saved before sections could be added list the apps under Suite and More here.
      suite: item => layoutList_(item, id => LAYOUT_LINKS.includes(id)),
      more: item => layoutList_(item, id => LAYOUT_LINKS.includes(id)),
      names: item => layoutObject_(item, layoutReaders_([...LAYOUT_LINKS, "add", "suite", "more"], layoutText_(30))),
      position: layoutChoice_(["left", "right", "top"]),
      brand: layoutText_(30),
      mark: layoutText_(3)
    }),
    look: layoutLook_,
    apps: apps => layoutObject_(apps, layoutReaders_(LAYOUT_PAGES, page => layoutObject_(page, {
      look: layoutLook_,
      heading: layoutText_(60, "Page titles"),
      notice: layoutText_(200, "Messages"),
      // The choices for each app are in docs/appearance.js, which ignores any that it doesn't know.
      options: item => layoutObject_(item, layoutReaders_(Object.keys(item || {}).filter(block).slice(0, 10), choice => {
        if (!/^[a-z0-9]{1,20}$/.test(choice)) throw new Error("The layout has an invalid choice.");
        return choice;
      })),
      hidden: item => layoutList_(item, block),
      order: item => layoutObject_(item, layoutReaders_(Object.keys(item || {}).filter(block), ids => layoutList_(ids, block)))
    })))
  });
}

// The apps each person chose for their own side bar, or null while they use the design's menu.
// Names, order and sections always come from the design.
const SIDEBAR_STANDARD = "standard";
const sidebarKey_ = email => "sidebar." + emailDigest_(email.toLowerCase());

function sidebarRead_(store, email) {
  const saved = deviceRead_(store, sidebarKey_(email));
  return !saved || saved === SIDEBAR_STANDARD ? null : JSON.parse(saved);
}

function sidebarSave_(store, email, value) {
  const apps = value === null ? SIDEBAR_STANDARD
    : JSON.stringify(layoutList_(value, id => id !== "today" && LAYOUT_LINKS.includes(id)));
  deviceSave_(store, sidebarKey_(email), apps, SIDEBAR_STANDARD);
}

// The caller holds the script lock and has checked that the actor may change the design.
function layoutAdmin_(store, actor, action, value) {
  const previous = store.getProperty(LAYOUT_PREVIOUS_KEY);
  if (action === "platform-admin-layout") return { layout: layoutRead_(store), canUndo: Boolean(previous) };
  let next;
  let nextPhone;
  if (action === "platform-admin-layout-save") {
    if (!value.layout || typeof value.layout !== "object" || Array.isArray(value.layout)) throw new Error("The layout is invalid.");
    const { phone, ...computer } = value.layout;
    next = layoutPack_(layoutValidate_(computer));
    nextPhone = phone === undefined ? "" : layoutPack_(layoutValidate_(phone));
  } else if (action === "platform-admin-layout-undo") {
    if (!previous) throw new Error("There is no earlier design to go back to.");
    next = previous;
    nextPhone = store.getProperty(LAYOUT_PHONE_PREVIOUS_KEY) || "";
  } else throw new Error("Unknown administration action.");
  layoutStore_(store, next, nextPhone, actor, action.endsWith("undo") ? "Went back to the previous design" : "Published a new design");
  return { layout: layoutRead_(store), canUndo: Boolean(store.getProperty(LAYOUT_PREVIOUS_KEY)) };
}

function layoutStore_(store, next, nextPhone, actor, message, details) {
  const current = store.getProperty(LAYOUT_KEY) || "{}";
  const currentPhone = store.getProperty(LAYOUT_PHONE_KEY) || "";
  if (next === current && nextPhone === currentPhone) return;
  store.setProperties({ [LAYOUT_KEY]: next, [LAYOUT_PREVIOUS_KEY]: current,
    [LAYOUT_PHONE_KEY]: nextPhone, [LAYOUT_PHONE_PREVIOUS_KEY]: currentPhone,
    ...platformAuditEntry_(actor, message, "", details) });
}

// App manager changes one app and leaves the rest of the design as it is.
// The caller holds the script lock and has checked that the actor may change this app.
function layoutAppAdmin_(store, actor, action, value) {
  const { app } = value;
  if (!LAYOUT_PAGES.includes(app)) throw new Error("Choose a valid app.");
  const { phone, ...computer } = layoutRead_(store);
  if (action === "platform-admin-app-settings-save") {
    const change = (layout, settings) => {
      if (!settings || typeof settings !== "object") throw new Error("The layout is invalid.");
      const next = JSON.parse(JSON.stringify(layout));
      const names = { ...next.menu?.names, [app === "login" ? "today" : app]: settings.name };
      next.menu = { ...next.menu, names };
      next.apps = { ...next.apps, [app]: settings.page || {} };
      // JSON drops a name that isn't set.
      return layoutPack_(layoutValidate_(JSON.parse(JSON.stringify(next))));
    };
    const next = change(computer, value.computer);
    const nextPhone = change(phone || computer, value.phone);
    layoutStore_(store, next, phone || nextPhone !== next ? nextPhone : "", actor, "Changed app settings", { app });
  } else if (action !== "platform-admin-app-settings") throw new Error("Unknown administration action.");
  return { layout: layoutRead_(store) };
}
