import type { Itinerary } from "./assistantApi";
import type { Trip } from "./trip";

const cacheName = "trip-jinx-offline";
const accountKey = "/offline/account";

export async function activateOfflineAccount(username: string) {
  if (!("caches" in window)) return;
  const cache = await caches.open(cacheName);
  const owner = await cache.match(accountKey);
  if ((await owner?.text()) === username) return;
  await caches.delete(cacheName);
  await (await caches.open(cacheName)).put(accountKey, new Response(username));
}

export async function clearOfflineTrips() {
  if ("caches" in window) await caches.delete(cacheName);
}

export async function offlineTripCache(username: string) {
  if (!("caches" in window) || !("serviceWorker" in navigator) || !await caches.has(cacheName)) return null;
  const [cache, registration] = await Promise.all([caches.open(cacheName), navigator.serviceWorker.getRegistration()]);
  if (!registration?.active) return null;
  const owner = await cache.match(accountKey);
  return (await owner?.text()) === username ? cache : null;
}

export const offlineTripPath = (trip: Trip) => `/offline/trips/${trip.id}`;

export async function storeOfflineTrip(cache: Cache, trip: Trip, dates: string, itinerary: Itinerary) {
  const { dayHeading, transportModes } = await import("./ItineraryDays");
  const days = itinerary.days.map((day, index) => ({
    title: dayHeading(day.title, index),
    stops: day.stops.map(({ name, address, detail, transfers }) => ({
      name, address, detail,
      transfers: transfers?.map((leg) => ({
        title: `${transportModes[leg.mode].label} · ${leg.origin} → ${leg.destination}`,
        detail: leg.detail,
        notes: [
          leg.departure_on,
          ["flight", "train", "bus", "ferry"].includes(leg.mode) && !leg.schedule_on_date
            ? "Уточнить расписание" : null,
          leg.road && `≈ ${(leg.road.distance / 1000).toLocaleString("ru", { maximumFractionDigits: 1 })} км · ${Math.max(1, Math.round(leg.road.time / 60))} мин`,
          leg.road?.ferry && "Есть паром",
          leg.crosses_border && (leg.border_crossing ? `Пункт пропуска ${leg.border_crossing}` : "Пересечение границы"),
        ].filter(Boolean),
      })) ?? [],
    })),
  }));
  await cache.put(offlineTripPath(trip), Response.json({ title: trip.title, dates, days }));
}
