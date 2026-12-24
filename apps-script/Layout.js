// The design that the owner or a layout manager publishes from the Layout manager in Administration. Every app reads it.
// Only changes from the original design are stored, so an empty object is the original design.
const LAYOUT_KEY = "platform.layout";
const LAYOUT_PREVIOUS_KEY = "platform.layout.previous";
// Phones have their own design, in its own property. Without one, phones use the computer design.
const LAYOUT_PHONE_KEY = "platform.layout.phone";
const LAYOUT_PHONE_PREVIOUS_KEY = "platform.layout.phone.previous";
// Script Properties hold at most 9 KB per value.
const LAYOUT_LIMIT = 8800;
const LAYOUT_LINKS = ["today", "cal", "checklist", "messaging", "schedule", "email", "motivation", "inventory",
  "home", "money", "planning", "document", "spreadsheet", "presentation"];
const LAYOUT_PAGES = ["login", ...LAYOUT_LINKS.slice(1)];
const LAYOUT_FONTS = ["system", "humanist", "classic", "rounded", "serif", "oldstyle", "slab", "mono"];
const LAYOUT_CHOICES = { font: LAYOUT_FONTS, headings: LAYOUT_FONTS, size: ["small", "normal", "large", "larger"],
  corners: ["square", "slight", "normal", "round"], shadow: ["none", "normal", "strong"],
  width: ["narrow", "normal", "wide", "full"] };
const LAYOUT_COLORS = ["accent", "page", "surface", "ink"];

function layoutRead_(store = PropertiesService.getScriptProperties()) {
  const phone = store.getProperty(LAYOUT_PHONE_KEY);
  return { ...JSON.parse(store.getProperty(LAYOUT_KEY) || "{}"), ...(phone && { phone: JSON.parse(phone) }) };
}

function layoutList_(value, allowed) {
  if (!Array.isArray(value) || value.length > 40 || new Set(value).size !== value.length || !value.every(allowed)) {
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

function layoutText_(limit) {
  return value => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text.length > limit) throw new Error("Menu names must be 1 to " + limit + " characters.");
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
  const layout = layoutObject_(value, {
    menu: menu => layoutObject_(menu, {
      order: item => layoutList_(item, id => LAYOUT_LINKS.includes(id)),
      hidden: item => layoutList_(item, id => id !== "today" && (id === "add" || LAYOUT_LINKS.includes(id))),
      names: item => layoutObject_(item, layoutReaders_([...LAYOUT_LINKS, "add"], layoutText_(30))),
      position: layoutChoice_(["left", "right", "top"]),
      brand: layoutText_(30),
      mark: layoutText_(3)
    }),
    look: layoutLook_,
    apps: apps => layoutObject_(apps, layoutReaders_(LAYOUT_PAGES, page => layoutObject_(page, {
      look: layoutLook_,
      hidden: item => layoutList_(item, block),
      order: item => layoutObject_(item, layoutReaders_(Object.keys(item || {}).filter(block), ids => layoutList_(ids, block)))
    })))
  });
  if (JSON.stringify(layout).length > LAYOUT_LIMIT) throw new Error("This design has too many separate settings to save. Reset some apps to match every app.");
  return layout;
}

// The caller holds the script lock and has checked that the actor may change the design.
function layoutAdmin_(store, actor, action, value) {
  const current = store.getProperty(LAYOUT_KEY) || "{}";
  const currentPhone = store.getProperty(LAYOUT_PHONE_KEY) || "";
  const previous = store.getProperty(LAYOUT_PREVIOUS_KEY);
  if (action === "platform-admin-layout") return { layout: layoutRead_(store), canUndo: Boolean(previous) };
  let next;
  let nextPhone;
  if (action === "platform-admin-layout-save") {
    if (!value.layout || typeof value.layout !== "object" || Array.isArray(value.layout)) throw new Error("The layout is invalid.");
    const { phone, ...computer } = value.layout;
    next = JSON.stringify(layoutValidate_(computer));
    nextPhone = phone === undefined ? "" : JSON.stringify(layoutValidate_(phone));
  } else if (action === "platform-admin-layout-undo") {
    if (!previous) throw new Error("There is no earlier design to go back to.");
    next = previous;
    nextPhone = store.getProperty(LAYOUT_PHONE_PREVIOUS_KEY) || "";
  } else throw new Error("Unknown administration action.");
  if (next !== current || nextPhone !== currentPhone) {
    store.setProperties({ [LAYOUT_KEY]: next, [LAYOUT_PREVIOUS_KEY]: current,
      [LAYOUT_PHONE_KEY]: nextPhone, [LAYOUT_PHONE_PREVIOUS_KEY]: currentPhone,
      ...platformAuditEntry_(actor, action.endsWith("undo") ? "Went back to the previous design" : "Published a new design") });
  }
  return { layout: layoutRead_(store), canUndo: Boolean(store.getProperty(LAYOUT_PREVIOUS_KEY)) };
}
