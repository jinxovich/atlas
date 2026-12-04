self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() =>
    new Response(
      '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Атлас путешествий</title><body style="background:#fbfaff;color:#19151f;font:16px system-ui;padding:24px"><h1>Атлас путешествий</h1><p>Подключись к сети, чтобы открыть атлас.</p></body></html>',
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    )
  ));
});
