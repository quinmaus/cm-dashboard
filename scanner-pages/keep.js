// Scans that aren't saved yet, kept in this browser for seven days. Each photo is stored once, apart from the list of pages.
export const DAYS = 7;
const KEEP = DAYS * 86400000, STORES = ["work", "photos"];
let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const opening = indexedDB.open("cm-scanner", 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore("work", { keyPath: "key" });
      opening.result.createObjectStore("photos", { keyPath: "id" }).createIndex("work", "work");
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
export const keep = (work, photos) => store("readwrite", (works, files) => { for (const [id, blob] of photos) files.put({ id, work: work.key, blob }); works.put(work); });
export const drop = key => store("readwrite", (works, files) => {
  works.delete(key);
  files.index("work").getAllKeys(key).onsuccess = event => { for (const id of event.target.result) files.delete(id); };
});
export const clear = () => store("readwrite", (...stores) => stores.forEach(each => { each.clear(); }));
export const photosOf = async key => new Map((await store("readonly", (works, files) => files.index("work").getAll(key))).map(({ id, blob }) => [id, blob]));
export async function kept(account) {
  const all = await store("readonly", works => works.getAll()), oldest = Date.now() - KEEP;
  for (const old of all.filter(work => work.stamp < oldest)) await drop(old.key);
  return all.filter(work => work.account === account && work.stamp >= oldest).sort((a, b) => b.stamp - a.stamp);
}
