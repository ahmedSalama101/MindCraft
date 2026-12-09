// Network-first for pages, cache-first for static assets. Works fully offline after first visit.
// The app's own cache name, unchanged. A worker serving a preview path takes a name of its own: the preview
// lives on the same origin as the app, and one shared name let either one serve the other's pages.
const CACHE = self.registration.scope.includes("/preview/") ? "mindcraft-preview-v1" : "mindcraft-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./"]))); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const isNav = req.mode === "navigate";
  e.respondWith(
    // A navigation is asked for with no cache in the way: the point of network-first is the network, and
    // the browser's own HTTP cache answers a navigation for ten minutes on the host this ships to.
    (isNav ? fetch(req, { cache: "no-store" }) : caches.match(req).then((h) => h || fetch(req)))
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })
      .catch(() => caches.match(req).then((h) => h || caches.match("./")))
  );
});
