import { useEffect, useState } from "react";
import { api } from "./api";
import { ItemSummary } from "./TripWorkspace";
import type { SharedItem } from "./workspace";
import "./TripsPanel.css";

interface SharedTrip {
  title: string;
  start_on: string | null;
  end_on: string | null;
  items: SharedItem[];
}

export default function SharedTripPage({ token }: { token: string }) {
  const [trip, setTrip] = useState<SharedTrip | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<SharedTrip>("/trips/shared", {
      method: "POST", body: JSON.stringify({ token }), signal: controller.signal, credentials: "omit",
    }).then((result) => {
      if (!controller.signal.aborted) setTrip(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Поездка недоступна.");
    });
    return () => controller.abort();
  }, [token]);
  return <main className="shared-trip-page">
    <a className="travel-link" href="/">Атлас путешествий</a>
    <h1>{trip?.title ?? "Поездка"}</h1>
    {error ? <p className="notice" role="alert">{error}</p> : trip ? <>
      {(trip.start_on || trip.end_on) && <p>{[trip.start_on, trip.end_on].filter(Boolean).join(" — ")}</p>}
      {trip.items.length ? <ol className="trip-workspace-list">
        {trip.items.map((item, index) => <li key={index}><ItemSummary item={item} /></li>)}
      </ol> : <p className="empty">Маршрут пока пуст.</p>}
    </> : <p role="status">Открываю поездку…</p>}
  </main>;
}
