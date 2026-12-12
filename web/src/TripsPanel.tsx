import { ArrowLeft, CalendarDays, Check, ChevronRight, Luggage, MessageCircle, Pencil, Plus, Undo2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, type Place } from "./api";
import type { Itinerary, RouteOption } from "./assistantApi";
import { ItineraryDays } from "./ItineraryDays";
import { RouteDetails } from "./RouteDetails";
import { TripWorkspace } from "./TripWorkspace";
import { useContentEntrance } from "./motion";
import type { Trip, TripDetails, TripStatus } from "./trip";
import type { TripItem } from "./workspace";
import "./TripsPanel.css";

interface Props {
  trips: Trip[] | null;
  username: string;
  requestedTrip: { id: string; place?: Place } | null;
  decisionVersion: number;
  onPickMap: (tripId: string) => void;
  onAskAssistant: (tripId: string, item: TripItem, revision: number) => void;
  onOpenSupport: (tripId: string) => void;
  onLeaveTrip: () => void;
  loadError: string;
  onRetry: () => void;
  onPlan: () => void;
  onPlace: (id: string) => void;
  onTripChange: (trip: Trip) => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}

const calendarDate = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeZone: "UTC" });
const dateLabel = (value: string) => calendarDate.format(new Date(value + "T00:00:00Z"));

function dates({ start_on: start, end_on: end }: TripDetails) {
  if (start && end && start !== end) return `${dateLabel(start)} — ${dateLabel(end)}`;
  return start ? dateLabel(start) : end ? `До ${dateLabel(end)}` : "";
}

function SavedItinerary({ trip, onPlace, showError }: {
  trip: Trip;
  onPlace: Props["onPlace"];
  showError: Props["showError"];
}) {
  const [itinerary, setItinerary] = useState<Itinerary | RouteOption | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    const endpoint = trip.route_option ? "route" : "itinerary";
    api<Itinerary | RouteOption>(`/trips/${trip.id}/${endpoint}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setItinerary(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    });
    return () => controller.abort();
  }, [retry, showError, trip.id, trip.route_option]);

  if (error) return <div>
    <p className="notice" role="alert">{error}</p>
    <button className="light-button" type="button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
  </div>;
  if (!itinerary) return <p className="empty" role="status">Загружаю маршрут…</p>;
  return <section className="trip-itinerary" aria-label="Маршрут по дням">
    {"directions" in itinerary ? <RouteDetails option={itinerary} expanded />
      : <ItineraryDays itinerary={itinerary} turnId={trip.assistant_turn_id!} onPlace={onPlace} />}
  </section>;
}

export function TripsPanel({
  trips, username, requestedTrip, decisionVersion, onPickMap, onAskAssistant, onOpenSupport, onLeaveTrip,
  loadError, onRetry, onPlan, onPlace, onTripChange, showError,
}: Props) {
  const [category, setCategory] = useState<TripStatus>("planned");
  const [activeId, setActiveId] = useState<string | null>(requestedTrip?.id ?? null);
  const [pickedCity, setPickedCity] = useState<Place | undefined>(requestedTrip?.place);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const active = trips?.find(({ id }) => id === activeId);
  const planned = category === "planned";
  const items = trips?.filter(({ status }) => status === category);
  const body = useContentEntrance<HTMLDivElement>(editing ? "form" : active?.id ?? category);

  function back() {
    if (editing) setEditing(false);
    else { setActiveId(null); setPickedCity(undefined); onLeaveTrip(); }
    setError("");
  }

  async function save(options: RequestInit) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const trip = await api<Trip>(active ? `/trips/${active.id}` : "/trips", options);
      onTripChange(trip);
      setEditing(false);
      return trip;
    } catch (failure) {
      showError(failure, setError);
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const details: TripDetails = {
      title: String(form.get("title") ?? "").trim(),
      start_on: String(form.get("start_on") || "") || null,
      end_on: String(form.get("end_on") || "") || null,
    };
    if (!details.title) {
      setError("Укажи название поездки.");
      return;
    }
    if (details.start_on && details.end_on && details.end_on < details.start_on) {
      setError("Дата окончания должна быть не раньше начала поездки.");
      return;
    }
    void save({
      method: active ? "PATCH" : "POST",
      body: JSON.stringify(active ? { details } : { ...details, status: category }),
    });
  }

  async function moveTrip() {
    const status = active?.status === "planned" ? "completed" : "planned";
    if (await save({ method: "PATCH", body: JSON.stringify({ status }) })) {
      setActiveId(null);
      onLeaveTrip();
      setCategory(status);
    }
  }

  return <>
    <div className="panel-head trip-head">
      {(active || editing) && <button className="back" type="button" disabled={pending} onClick={back}>
        <ArrowLeft size={17} /> {editing ? "Назад" : "Поездки"}
      </button>}
      <h1>{editing ? active ? "Редактирование" : "Новая поездка" : active?.title ?? "Поездки"}</h1>
      {!active && !editing && <div className="trip-tabs" role="group" aria-label="Категории поездок">
        <button type="button" aria-pressed={planned} onClick={() => setCategory("planned")}>Планы</button>
        <button type="button" aria-pressed={!planned} onClick={() => setCategory("completed")}>Прошедшие</button>
      </div>}
      {active && !editing && dates(active) && <p className="trip-date"><CalendarDays size={16} /> {dates(active)}</p>}
    </div>
    <div ref={body} className="browse trip-body">
      {error && <p className="notice" role="alert">{error}</p>}
      {editing ? <form className="visit-form trip-form" onSubmit={submit}>
        <label>Название<input name="title" maxLength={120} required defaultValue={active?.title} placeholder="Например, выходные в Тбилиси" /></label>
        <div className="trip-dates">
          <label>Начало<input name="start_on" type="date" defaultValue={active?.start_on ?? ""} /></label>
          <label>Окончание<input name="end_on" type="date" defaultValue={active?.end_on ?? ""} /></label>
        </div>
        <button className="primary" type="submit" disabled={pending}><Check size={17} />{pending ? "Сохраняю…" : "Сохранить"}</button>
      </form> : active ? <>
        <div className="trip-actions">
          <button className="primary" type="button" onClick={() => onOpenSupport(active.id)}>
            <MessageCircle size={17} /> Trip Supporter
          </button>
          {(active.role ?? "owner") === "owner" && <>
            <button className="light-button" type="button" onClick={() => setEditing(true)} disabled={pending}><Pencil size={15} /> Изменить</button>
            <button className="light-button" type="button" onClick={moveTrip} disabled={pending}>
            {active.status === "planned" ? <><Check size={16} /> Завершить поездку</> : <><Undo2 size={16} /> Вернуть в планы</>}
            </button>
          </>}
        </div>
        <TripWorkspace key={active.id} trip={active} username={username} selectedPlace={pickedCity}
          decisionVersion={decisionVersion} onPickMap={() => onPickMap(active.id)}
          onAskAssistant={(item, revision) => onAskAssistant(active.id, item, revision)}
          onPlace={onPlace} showError={showError} />
        {(active.role ?? "owner") === "owner" && active.assistant_turn_id && <details className="trip-workspace-section">
          <summary>Исходный план Trip Supporter</summary>
          <SavedItinerary key={active.id} trip={active} onPlace={onPlace} showError={showError} />
        </details>}
      </> : <>
        <div className="trip-actions">
          {planned && <button className="primary" type="button" onClick={onPlan}><MessageCircle size={17} /> Спланировать поездку</button>}
          <button className="light-button" type="button" onClick={() => setEditing(true)}><Plus size={17} /> {planned ? "Добавить вручную" : "Добавить поездку"}</button>
        </div>
        {loadError && <div>
          <p className="notice" role="alert">{loadError}</p>
          <button className="light-button" type="button" onClick={onRetry}>Повторить</button>
        </div>}
        {items?.length ? <ul className="place-list trip-list">
          {items.map((trip) => <li key={trip.id}>
            <button type="button" onClick={() => { setPickedCity(undefined); setActiveId(trip.id); }}>
              <span className="place-icon"><Luggage size={17} /></span>
              <span className="place-text"><strong>{trip.title}</strong>{dates(trip) && <small>{dates(trip)}</small>}</span>
              <ChevronRight size={16} />
            </button>
          </li>)}
        </ul> : !loadError && (trips ? <p className="empty">{planned ? "Пока нет запланированных поездок." : "Пока нет прошедших поездок."}</p> :
          <p className="empty" role="status">Загружаю поездки…</p>)}
        <a className="travel-link" href="/offline-trips.html">Скачанные поездки</a>
      </>}
    </div>
  </>;
}
