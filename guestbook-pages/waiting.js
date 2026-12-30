// Pages that guests have signed but that haven't reached the service yet. They are kept in this browser,
// so a lost connection, a reload or a flat battery doesn't lose them.
import { post } from "./book.js?v=1";

let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("cm-guestbook", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("waiting", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database.then(opened => new Promise((resolve, reject) => {
    const transaction = opened.transaction("waiting", mode), request = run(transaction.objectStore("waiting"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  }));
}

// Kept in memory as well, for browsers that won't store anything.
const held = new Map();
let changed = () => {};
let problem = "";
export const waiting = { get count() { return held.size; }, get problem() { return problem; } };

export async function start(book, onchange) {
  changed = onchange;
  const saved = await store("readonly", items => items.getAll()).catch(() => []);
  for (const item of saved) if (item.book === book) held.set(item.key, item);
  addEventListener("online", send);
  setInterval(() => { if (held.size) send(); }, 20000);
  send();
}

export async function add(book, page) {
  const item = { key: crypto.randomUUID(), book, page, at: Date.now() };
  held.set(item.key, item);
  // Wait for this, so the page is safe before the guest is thanked.
  await store("readwrite", items => items.put(item)).catch(() => {});
  send();
}

let sending;
export function send() {
  return sending ||= (async () => {
    // A page signed while others are on their way is sent in the same turn.
    const tried = new Set();
    for (let item; item = [...held.values()].find(({ key }) => !tried.has(key));) {
      tried.add(item.key);
      try {
        await post("sign", { id: item.book, key: item.key, page: item.page, waited: Date.now() - item.at });
        held.delete(item.key);
        problem = "";
        await store("readwrite", items => items.delete(item.key)).catch(() => {});
      } catch (error) {
        problem = error.offline ? "" : error.message;
        if (error.offline) break;
      }
      changed();
    }
  })().finally(() => { sending = undefined; changed(); });
}
