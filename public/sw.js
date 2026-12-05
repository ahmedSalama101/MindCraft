// Network-first for pages, cache-first for static assets. Works fully offline after first visit.
// Bumped when the storage format changes: the update is forced rather than left to chance, so an old
// shell is not left running against notes it cannot read.
const CACHE = "mindcraft-v2";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./"]))); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const isNav = req.mode === "navigate";
  e.respondWith(
    (isNav ? fetch(req) : caches.match(req).then((h) => h || fetch(req)))
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })
      .catch(() => caches.match(req).then((h) => h || caches.match("./")))
  );
});
