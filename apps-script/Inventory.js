function inventoryPrefix_(email) {
  return "inventory." + emailDigest_(email.toLowerCase()) + ".";
}

function inventoryItems_(records, email) {
  const prefix = inventoryPrefix_(email);
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json));
}

function inventoryRequest_(claims, action, value = {}) {
  const store = PropertiesService.getScriptProperties();
  const email = claims.email;
  if (action === "inventory-list") {
    const records = store.getProperties();
    const files = platformCanUse_(email, "files", claims);
    const home = platformCanUse_(email, "home", claims);
    const maintenance = home ? Object.entries(records)
      .filter(([key]) => key.startsWith(everydayPrefix_(email))).map(([, json]) => JSON.parse(json))
      .filter(item => item.type === "maintenance").map(({ id, title, day }) => ({ id, title, day })) : [];
    const items = inventoryItems_(records, email).map(item => ({
      ...item, file: files ? item.file : "", maintenanceId: home ? item.maintenanceId : ""
    })).sort((a, b) => a.title.localeCompare(b.title));
    return { items, files, home, maintenance };
  }
  if (!["inventory-save", "inventory-delete"].includes(action) || !scheduleId_(value.id)) {
    throw new Error("Choose a valid inventory item.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(email, "inventory", claims);
    const key = inventoryPrefix_(email) + value.id;
    const previous = JSON.parse(store.getProperty(key) || "null");
    if ((previous?.revision || null) !== (value.revision || null)) {
      throw new Error("This item changed. Refresh Inventory and try again.");
    }
    if (action === "inventory-delete") {
      store.deleteProperty(key);
      return {};
    }
    const item = {
      id: value.id, revision: Utilities.getUuid(), title: scheduleText_(value.title, 120),
      location: calendarText_(value.location || "", 100), category: calendarText_(value.category || "", 60),
      notes: calendarText_(value.notes || "", 600), file: previous?.file || "", maintenanceId: previous?.maintenanceId || ""
    };
    if (!Number.isInteger(value.quantity) || value.quantity < 1 || value.quantity > 100000) throw new Error("Enter a quantity from 1 to 100,000.");
    item.quantity = value.quantity;
    if (Object.prototype.hasOwnProperty.call(value, "file")) {
      platformAccess_(email, "files", claims);
      item.file = calendarText_(value.file, 500);
      if (item.file && !/^https:\/\/files\.charlesmaus\.com\/[^\s\\]*$/i.test(item.file)) {
        throw new Error("Use an HTTPS link from files.charlesmaus.com.");
      }
    }
    if (Object.prototype.hasOwnProperty.call(value, "maintenanceId")) {
      platformAccess_(email, "home", claims);
      const id = value.maintenanceId;
      const linked = scheduleId_(id) && JSON.parse(store.getProperty(everydayPrefix_(email) + id) || "null");
      if (id && linked?.type !== "maintenance" && id !== previous?.maintenanceId) {
        throw new Error("Choose a maintenance item from Home & Errands.");
      }
      item.maintenanceId = id;
    }
    planningWrite_(store, key, item);
    return {};
  } finally {
    lock.releaseLock();
  }
}
