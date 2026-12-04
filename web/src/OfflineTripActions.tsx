import { Download, ExternalLink, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Itinerary } from "./assistantApi";
import { offlineTripCache, offlineTripPath, storeOfflineTrip } from "./offlineTrips";
import type { Trip } from "./trip";

export function OfflineTripActions({ username, trip, dates, itinerary }: {
  username: string;
  trip: Trip;
  dates: string;
  itinerary: Itinerary;
}) {
  const [saved, setSaved] = useState<{ title: string; dates: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = offlineTripPath(trip);

  useEffect(() => {
    let active = true;
    void offlineTripCache(username).then(async (cache) => {
      const copy = await (await cache?.match(path))?.json();
      if (active) setSaved(copy ?? null);
    }).catch(() => {});
    return () => { active = false; };
  }, [path, username]);

  async function changeCopy(remove = false) {
    setBusy(true);
    setError("");
    try {
      const cache = await offlineTripCache(username);
      if (!cache) throw new Error("Офлайн-копия недоступна в этом браузере. Попробуй обновить страницу.");
      if (remove) {
        await cache.delete(path);
        setSaved(null);
      } else {
        await storeOfflineTrip(cache, trip, dates, itinerary);
        setSaved({ title: trip.title, dates });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось изменить офлайн-копию.");
    } finally {
      setBusy(false);
    }
  }

  const stale = saved && (saved.title !== trip.title || saved.dates !== dates);
  return <div className="trip-offline">
    <div className="trip-actions">
      {(!saved || stale) && <button className="light-button" type="button" disabled={busy} onClick={() => void changeCopy()}>
        <Download size={16} /> {busy ? "Сохраняю…" : stale ? "Обновить офлайн-копию" : "Сохранить офлайн"}
      </button>}
      {saved && <>
        <a className="light-button" href={path}><ExternalLink size={16} /> Открыть офлайн</a>
        <button className="light-button" type="button" aria-label="Удалить офлайн-копию" title="Удалить офлайн-копию"
          disabled={busy} onClick={() => void changeCopy(true)}><Trash2 size={16} /></button>
      </>}
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
  </div>;
}
