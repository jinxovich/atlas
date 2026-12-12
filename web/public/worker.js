const offlineShell = "atlas-offline-shell-v1";
const offlinePage = "/offline-trips.html";
const offlineAssets = [offlinePage, "/offline-store.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(offlineShell).then((cache) => cache.addAll(offlineAssets)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith("atlas-offline-shell-") && key !== offlineShell)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (offlineAssets.includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
  } else if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match(offlinePage)));
  }
});
