self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() =>
    new Response(
      '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Trip Jinx</title><body style="background:#0c1722;color:#e8f0ec;font:16px system-ui;padding:24px"><h1>Trip Jinx</h1><p>Подключись к сети, чтобы открыть журнал.</p></body></html>',
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    )
  ));
});
