// Keeps this app's own program files on the device so it opens without internet.
// Requests to Google, CM Apps sign-in and live sharing are never touched, and
// documents and account data are never stored here.
// offline/build.js fills in these three values for every build.
const VERSION = "__VERSION__", ENTRY = "__ENTRY__", FILES = __FILES__;
const CACHE = "cm-offline-files", PAGE = "/?page=" + VERSION, LIST = "/?files";
const hashed = path => /^\/assets\/.+-[\w-]{8}\.\w+$/.test(path);

async function download(path) {
  const response = await fetch(path, {cache: hashed(path) ? "default" : "reload"});
  // The site answers a missing file with the home page, which must not be kept.
  if (response.status !== 200 || response.redirected ||
      path !== "/" && response.headers.get("Content-Type")?.includes("text/html")) throw Error("Could not keep " + path);
  return response;
}

async function install() {
  const cache = await caches.open(CACHE), waiting = [...FILES];
  // Files that did not change since the last release are already here.
  const worker = async () => {
    for (let path; (path = waiting.shift());) {
      if (!hashed(path) || !await cache.match(path)) await cache.put(path, await download(path));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const page = await download("/");
  if (!(await page.clone().text()).includes(ENTRY)) throw Error("A newer release is being published.");
  await cache.put(PAGE, page);
  await self.skipWaiting();
}

async function activate() {
  const cache = await caches.open(CACHE);
  // Tabs opened before this release may still need the previous files.
  const previous = await cache.match(LIST).then(saved => saved?.json()) || [];
  const keep = new Set([...FILES, ...previous, PAGE, LIST]);
  for (const request of await cache.keys()) {
    const {pathname, search} = new URL(request.url);
    if (!keep.has(pathname + search)) await cache.delete(request);
  }
  await cache.put(LIST, Response.json(FILES));
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
}

self.addEventListener("install", event => event.waitUntil(install()));
self.addEventListener("activate", event => event.waitUntil(activate()));

async function openApp(request) {
  const saved = () => caches.open(CACHE).then(cache => cache.match(PAGE));
  const online = fetch(request);
  // A connection that hangs counts as no connection.
  const slow = new Promise(resolve => setTimeout(resolve, 4000)).then(saved).then(page => page || online);
  try {
    const response = await Promise.race([online, slow]);
    return response.status >= 500 && await saved() || response;
  } catch (error) {
    const page = await saved();
    if (page) return page;
    throw error;
  }
}

async function openFile(request) {
  const cache = await caches.open(CACHE);
  return await cache.match(request) || fetch(request);
}

self.addEventListener("fetch", event => {
  const {request} = event, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate") { if (url.pathname === "/") event.respondWith(openApp(request)); }
  else if (hashed(url.pathname) || FILES.includes(url.pathname)) event.respondWith(openFile(request));
});
