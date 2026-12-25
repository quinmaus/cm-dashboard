// Roomier storage for apps whose records could fill Script Properties, which every app shares and
// which hold about 500 KB. The records are in the storage service (storage/worker.js). It trusts this
// backend completely, so check access before calling it, as with Script Properties.
//
// cloudStore_() works like PropertiesService.getScriptProperties(), except that getProperties needs one or
// more prefixes. Each call goes over the internet, so read or change several records in one call.
const STORAGE_KEY = "storage.key";

function cloudStore_() {
  const send = storageRequest_;
  return {
    getProperty: key => send({ get: [key] })[key] ?? null,
    getProperties: (...prefixes) => prefixes.length ? send({ list: prefixes }) : {},
    setProperty: (key, value) => { send({ set: { [key]: value } }); },
    setProperties: values => { send({ set: values }); },
    deleteProperty: key => { send({ remove: [key] }); },
    // Removes first, then saves. Either all of it happens or none of it.
    update: ({ set, remove, removePrefix }) => { send({ set, remove, removePrefix }); }
  };
}

function storageKey_() {
  const store = PropertiesService.getScriptProperties();
  if (!store.getProperty(STORAGE_KEY)) {
    store.setProperty(STORAGE_KEY, (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""));
  }
  return store.getProperty(STORAGE_KEY);
}

function storageRequest_(request) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Sign in again.");
  const failed = "Your saved items can’t be reached right now. Try again in a minute.";
  let response;
  try {
    response = UrlFetchApp.fetch("https://storage.charlesmaus.com/", { method: "post", contentType: "application/json",
      headers: { Authorization: "Bearer " + storageKey_() }, payload: JSON.stringify(request),
      muteHttpExceptions: true, followRedirects: false });
  } catch { throw new Error(failed); }
  if (response.getResponseCode() !== 200) throw new Error(failed);
  return JSON.parse(response.getContentText()).values;
}

// The storage service asks this before it accepts a key it hasn't seen. The answer gives nothing away:
// the key is random, and only its hash is compared.
function storageConfirm_(value) {
  const key = PropertiesService.getScriptProperties().getProperty(STORAGE_KEY);
  if (!key || typeof isChecklistApi_ !== "function" || !isChecklistApi_()) return { confirmed: false };
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)
    .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
  return { confirmed: value?.hash === hash };
}
