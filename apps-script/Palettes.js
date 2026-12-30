// Color palettes at palettes.charlesmaus.com. Each palette is one record in the shared storage service,
// under one prefix per person. Sites and Presentation read the same list.
const PALETTES_LIMIT = 200;
const PALETTES_COLORS = 10;

function palettesPrefix_(email) {
  return "palettes." + emailDigest_(email.toLowerCase()) + ".";
}

function palettesList_(records, prefix) {
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json))
    .sort((a, b) => b.changed - a.changed || a.name.localeCompare(b.name));
}

function palettesColors_(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > PALETTES_COLORS) {
    throw new Error("A palette has 2 to " + PALETTES_COLORS + " colors.");
  }
  const colors = value.map(color => typeof color === "string" ? color.toLowerCase() : "");
  if (!colors.every(color => /^#[0-9a-f]{6}$/.test(color))) throw new Error("Choose valid colors.");
  if (new Set(colors).size !== colors.length) throw new Error("Two of these colors are the same. Change or remove one.");
  return colors;
}

function palettesRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Color palettes is unavailable.");
  checklistSession_(claims, action);
  // Someone in Sites or Presentation also needs Color palettes to use their palettes there.
  platformAccess_(claims.email, "palettes", claims);
  value = value || {};
  const prefix = palettesPrefix_(claims.email);
  const cloud = cloudStore_();
  if (action === "palettes-list") return { palettes: palettesList_(cloud.getProperties(prefix), prefix) };
  if (claims.app !== "palettes" || !["palettes-save", "palettes-delete"].includes(action)) throw new Error("Invalid Color palettes action.");
  if (!scheduleId_(value.id)) throw new Error("Choose a valid palette.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = cloud.getProperties(prefix);
    const key = prefix + value.id;
    const saved = JSON.parse(records[key] || "null");
    const stale = (saved?.revision || null) !== (value.revision || null);
    const changed = () => new Error("This palette changed on another device. Reload the page, then try again.");
    if (action === "palettes-delete") {
      if (saved) {
        if (stale) throw changed();
        cloud.deleteProperty(key);
        delete records[key];
      }
      return { palettes: palettesList_(records, prefix) };
    }
    const next = { id: value.id, name: scheduleText_(value.name, 60), colors: palettesColors_(value.colors) };
    // Trying again after a lost answer is safe.
    const repeated = saved && saved.name === next.name && saved.colors.join() === next.colors.join();
    if (stale && !repeated) throw changed();
    if (!saved && Object.keys(records).length >= PALETTES_LIMIT) {
      throw new Error("You can keep up to " + PALETTES_LIMIT + " palettes. Delete one to make room.");
    }
    if (!repeated) {
      records[key] = JSON.stringify({ ...next, changed: Date.now(), revision: Utilities.getUuid() });
      cloud.setProperty(key, records[key]);
    }
    return { palettes: palettesList_(records, prefix) };
  } finally {
    lock.releaseLock();
  }
}
