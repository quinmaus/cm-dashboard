// Memory jar, at memories.charlesmaus.com and on Today: one good moment a day, sealed until December 31 of its year.
// Everything is in the storage service (Storage.js), one record per person and year, as { day: { text, photo, open } }.
// Photos have records of their own, so opening the app doesn't load them all.
const MEMORY_TEXT_LIMIT = 600;
// A JPEG of 100 KB, in base64. The browser shrinks photos to fit.
const MEMORY_PHOTO_LIMIT = 137000;
const MEMORY_REQUEST_LIMIT = 145000;

function memoriesPrefix_(email) {
  return "memories." + emailDigest_(email.toLowerCase()) + ".";
}

function memoryPhotosPrefix_(email) {
  return "memoryphotos." + emailDigest_(email.toLowerCase()) + ".";
}

function memoryIsOpen_(year, today) {
  return today >= year + "-12-31";
}

// What the browser may know about a jar. A sealed one gives away only how many moments are in it.
function memoryJar_(year, days, today) {
  const moments = Object.values(days);
  const open = memoryIsOpen_(year, today);
  return { year, count: moments.length, open, ...(open && { folded: moments.filter(moment => !moment.open).length }) };
}

function memoryDay_(day) {
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("Choose a day.");
  return day;
}

function memoriesRequest_(claims, action, value) {
  value = value || {};
  const email = claims.email;
  platformAccess_(email, "memories", claims);
  const store = cloudStore_();
  const prefix = memoriesPrefix_(email), photos = memoryPhotosPrefix_(email);
  const today = planningDay_(), yesterday = planningShift_(today, -1);
  const read = year => JSON.parse(store.getProperty(prefix + year) || "{}");

  const overview = () => {
    const jars = Object.fromEntries(Object.entries(store.getProperties(prefix)).map(([key, json]) => [key.slice(prefix.length), JSON.parse(json)]));
    const at = day => jars[day.slice(0, 4)]?.[day];
    const now = at(today);
    return { today, yesterday, missed: !at(yesterday), moment: now ? { text: now.text, photo: now.photo === true } : null,
      jars: Object.keys(jars).filter(year => Object.keys(jars[year]).length).sort().reverse().map(year => memoryJar_(year, jars[year], today)) };
  };

  if (action === "memories-list") return overview();
  if (action === "memories-today") {
    const { moment, jars } = overview();
    // A jar that just opened stays on Today for two weeks, or until every moment is unfolded.
    const opened = jars.find(jar => jar.folded && today <= planningShift_(jar.year + "-12-31", 14));
    return { today, added: moment !== null, count: jars.find(jar => jar.year === today.slice(0, 4))?.count || 0, opened: opened || null };
  }
  if (action === "memories-year") {
    const year = String(value.year);
    if (!/^\d{4}$/.test(year)) throw new Error("Choose a year.");
    if (!memoryIsOpen_(year, today)) throw new Error("This jar stays sealed until December 31.");
    return { year, moments: Object.entries(read(year)).sort(([a], [b]) => a.localeCompare(b))
      .map(([day, moment]) => ({ day, text: moment.text, photo: moment.photo === true, open: moment.open === true })) };
  }
  if (action === "memories-photo") {
    const day = memoryDay_(value.day);
    if (day !== today && !memoryIsOpen_(day.slice(0, 4), today)) throw new Error("This jar stays sealed until December 31.");
    return { photo: store.getProperty(photos + day) };
  }
  if (!["memories-save", "memories-delete", "memories-open"].includes(action)) throw new Error("Invalid Memory jar action.");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (action === "memories-open") {
      const year = String(value.year);
      if (!/^\d{4}$/.test(year) || !memoryIsOpen_(year, today)) throw new Error("This jar stays sealed until December 31.");
      if (!Array.isArray(value.days) || value.days.length > 366) throw new Error("Choose a moment.");
      const days = read(year);
      for (const day of value.days) if (Object.hasOwn(days, memoryDay_(day))) days[day].open = true;
      store.setProperty(prefix + year, JSON.stringify(days));
      return { jar: memoryJar_(year, days, today) };
    }
    const day = memoryDay_(value.day), year = day.slice(0, 4);
    const days = read(year), saved = Object.hasOwn(days, day) ? days[day] : null;
    if (action === "memories-delete") {
      if (day !== today && !memoryIsOpen_(year, today)) throw new Error("This moment is sealed until December 31.");
      delete days[day];
      store.update({ set: { [prefix + year]: JSON.stringify(days) }, remove: [photos + day] });
      return overview();
    }
    if (day !== today && day !== yesterday) throw new Error("You can add a moment for today or yesterday.");
    const text = typeof value.text === "string" ? value.text.trim() : "";
    if (!text || text.length > MEMORY_TEXT_LIMIT) throw new Error("Write 1 to " + MEMORY_TEXT_LIMIT + " characters.");
    if (day === yesterday && saved) {
      // Trying again after a lost reply sends the same words.
      if (saved.text === text) return overview();
      throw new Error("Yesterday’s moment is already in the jar.");
    }
    // Left out, the photo stays as it is. Null takes it away.
    const photo = value.photo;
    if (photo !== undefined && photo !== null && (typeof photo !== "string" || photo.length > MEMORY_PHOTO_LIMIT || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo))) {
      throw new Error("This photo can’t be saved. Try another one.");
    }
    const hasPhoto = photo === undefined ? saved?.photo === true : photo !== null;
    days[day] = { text, ...(hasPhoto && { photo: true }), ...(saved?.open && { open: true }) };
    store.update({ set: { [prefix + year]: JSON.stringify(days), ...(photo && { [photos + day]: photo }) }, remove: photo === null ? [photos + day] : [] });
    return overview();
  } finally {
    lock.releaseLock();
  }
}
