const CACHE_NAME = "tessera-atlas-v4";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon.svg",
  "/favicon-32x32.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

const MAX_CACHE_ENTRIES = 150;

// B-27: bound cache growth - old hashed assets are evicted oldest-first.
async function trimCache(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_CACHE_ENTRIES; i += 1) {
    await cache.delete(keys[i]);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.status === 200) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match("/index.html");
          return cached || (await caches.match("/")) || Response.error();
        })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      let cacheWrite = Promise.resolve();
      const networkFetch = fetch(req)
        .then((res) => {
          // Only full 200 responses are cacheable: Cache.put() rejects 206 (range) responses.
          // The write is not awaited so large assets and media keep streaming to the page.
          if (res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            cacheWrite = caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(cache)))
              .catch(() => {});
          }
          return res;
        })
        .catch(() => cached || Response.error());
      // Keep the worker alive until the background revalidation has finished writing the cache,
      // even when the cached copy was already returned to the page.
      event.waitUntil(networkFetch.then(() => cacheWrite, () => {}));
      return cached || networkFetch;
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((c) => "focus" in c);
      if (existing) return existing.focus();
      return self.clients.openWindow("/");
    })
  );
});
