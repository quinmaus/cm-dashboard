// Lets a screen start again without internet. It only covers /tv, not the app.
const files = ["/tv", "/sign.css?v=1", "/tv.css?v=1", "/config.js", "/draw.js?v=1", "/tv.js?v=1"];
const name = "cm-signs-tv-1";
self.addEventListener("install", event => event.waitUntil(caches.open(name).then(cache => cache.addAll(files)).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys()
  .then(names => Promise.all(names.filter(other => other.startsWith("cm-signs-tv-") && other !== name).map(other => caches.delete(other))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || !files.includes(url.pathname + url.search)) return;
  // The newest copy when there is internet, and the saved one when there isn't.
  event.respondWith(caches.open(name).then(async cache => {
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch (error) {
      const saved = await cache.match(event.request);
      if (saved) return saved;
      throw error;
    }
  }));
});
