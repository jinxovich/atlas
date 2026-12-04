const CACHE = "trip-jinx-offline";
const TRIP_PATH = /^\/offline\/trips\/[0-9a-f-]{36}$/i;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function page(title, content, status = 200) {
  return new Response(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Атлас</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #f7f4fc; color: #241a34; font: 16px/1.5 system-ui, sans-serif; }
      main { max-width: 700px; margin: auto; padding: 22px 18px 50px; overflow-wrap: anywhere; }
      nav { display: flex; flex-wrap: wrap; gap: 16px; }
      a { color: #52358a; text-underline-offset: .2em; }
      h1 { font-size: clamp(1.7rem, 5vw, 2.45rem); line-height: 1.15; margin: 24px 0 8px; }
      h2 { font-size: 1.18rem; margin: 0 0 12px; }
      h3 { font-size: 1rem; margin: 0; }
      p { margin: 4px 0; }
      .muted { color: #655975; font-size: .92rem; }
      section, .saved { margin: 16px 0; padding: 16px; border: 1px solid #e4d9f3; border-radius: 12px; background: white; }
      ol { padding-left: 1.35em; }
      li + li { margin-top: 16px; }
      li::marker { color: #6242a3; font-weight: 650; }
      aside { margin-bottom: 8px; padding: 9px 11px; border-left: 3px solid #bca3e1; background: #f7f4fc; }
    </style></head>
    <body><main><nav aria-label="Навигация"><a href="/">Атлас</a><a href="/offline/">Офлайн-поездки</a></nav>
    <h1>${escapeHtml(title)}</h1>${content}</main></body></html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
    },
  });
}

async function offlineResponse(path) {
  const cache = await caches.has(CACHE) ? await caches.open(CACHE) : null;
  if (TRIP_PATH.test(path)) {
    const stored = await cache?.match(path);
    if (!stored) return page("Поездка не сохранена", "<p>Сохрани маршрут офлайн в карточке поездки.</p>", 404);
    const trip = await stored.json();
    const days = trip.days.map((day) => `<section><h2>${escapeHtml(day.title)}</h2><ol>
      ${day.stops.map((stop) => `<li>${stop.transfers.map((leg) => `<aside>
        <strong>${escapeHtml(leg.title)}</strong><p>${escapeHtml(leg.detail)}</p>
        ${leg.notes.length ? `<p class="muted">${leg.notes.map(escapeHtml).join(" · ")}</p>` : ""}</aside>`).join("")}
        <h3>${escapeHtml(stop.name)}</h3>
        ${stop.address ? `<p class="muted">${escapeHtml(stop.address)}</p>` : ""}
        <p>${escapeHtml(stop.detail)}</p></li>`).join("")}
      </ol></section>`).join("");
    return page(trip.title, `<p class="muted">Офлайн-копия${trip.dates ? ` · ${escapeHtml(trip.dates)}` : ""}</p>${days}`);
  }

  const keys = (await cache?.keys() ?? []).filter((key) => TRIP_PATH.test(new URL(key.url).pathname));
  const saved = await Promise.all(keys.map(async (key) => {
    const trip = await (await cache.match(key))?.json();
    if (!trip) return "";
    return `<div class="saved"><a href="${new URL(key.url).pathname}">${escapeHtml(trip.title)}</a>
      ${trip.dates ? `<p class="muted">${escapeHtml(trip.dates)}</p>` : ""}</div>`;
  }));
  return page("Офлайн-поездки", saved.some(Boolean) ? saved.join("")
    : "<p>Подключись к сети, чтобы открыть атлас и сохранить маршруты поездок.</p>",
  path === "/offline/" ? 200 : 503);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.mode !== "navigate" || url.origin !== self.location.origin) return;
  if (url.pathname === "/offline/" || TRIP_PATH.test(url.pathname)) {
    event.respondWith(offlineResponse(url.pathname));
  } else {
    event.respondWith(fetch(event.request).catch(() => offlineResponse(url.pathname)));
  }
});
