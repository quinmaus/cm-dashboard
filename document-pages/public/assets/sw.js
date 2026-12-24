// Keeps CM Document's own program files so the app opens quickly.
// Requests to Google, CM Apps sign-in and live sharing are never touched.
const CACHE = "cm-document-files";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

async function openApp(request) {
  const cache = await caches.open(CACHE);
  let response;
  try { response = await fetch(request); }
  catch (error) {
    const saved = await cache.match("/");
    if (saved) return saved;
    throw error;
  }
  if (response.ok && !response.redirected) {
    const saved = await cache.match("/"), text = await response.clone().text();
    // A new release has new file names, so drop the old files.
    if (saved && await saved.text() !== text) await caches.delete(CACHE);
    await (await caches.open(CACHE)).put("/", response.clone());
  }
  return response;
}

async function openFile(request) {
  const saved = await caches.match(request, {cacheName: CACHE});
  if (saved) return saved;
  const response = await fetch(request);
  // The site answers a missing file with the home page, which must not be kept.
  if (response.status === 200 && !response.headers.get("Content-Type")?.includes("text/html")) {
    await (await caches.open(CACHE)).put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", event => {
  const {request} = event, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate") { if (url.pathname === "/") event.respondWith(openApp(request)); }
  else if (/^\/assets\/.+-[\w-]{8}\.\w+$/.test(url.pathname)) event.respondWith(openFile(request));
});
