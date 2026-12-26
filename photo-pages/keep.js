// Photos being edited, kept in this browser for seven days so that nothing is lost and saved ones can still be changed.
export const DAYS = 7;
const KEEP = DAYS * 86400000, STORES = ["work", "files"];
let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const opening = indexedDB.open("cm-photo", 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore("work", { keyPath: "key" });
      opening.result.createObjectStore("files", { keyPath: "key" });
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  }).catch(error => { database = null; throw error; });
  return database.then(db => new Promise((resolve, reject) => {
    const change = db.transaction(STORES, mode), result = run(...STORES.map(name => change.objectStore(name)));
    change.oncomplete = () => resolve(result?.result);
    change.onerror = change.onabort = () => reject(change.error);
  }));
}
// `photo` is the opened picture, and is only needed the first time.
export const keep = (work, photo) => store("readwrite", (works, files) => { if (photo) files.put({ key: work.key, photo }); works.put(work); });
export const drop = key => store("readwrite", (works, files) => { works.delete(key); files.delete(key); });
export const clear = () => store("readwrite", (...stores) => stores.forEach(each => { each.clear(); }));
export const photoOf = async key => (await store("readonly", (works, files) => files.get(key)))?.photo;
export async function kept(account) {
  const all = await store("readonly", works => works.getAll()), oldest = Date.now() - KEEP;
  for (const old of all.filter(work => work.stamp < oldest)) await drop(old.key);
  return all.filter(work => work.account === account && work.stamp >= oldest).sort((a, b) => b.stamp - a.stamp);
}
