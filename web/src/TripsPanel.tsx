import { ArrowLeft, CalendarDays, Check, ChevronRight, Luggage, MapPin, MessageCircle, Pencil, Plus, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "./api";
import { ItineraryDays } from "./ItineraryDays";
import { useContentEntrance } from "./motion";
import { currentTripDay, type RouteStop, type Trip, type TripDetails, type TripRoute, type TripStatus } from "./trip";
import "./TripsPanel.css";

interface Props {
  trips: Trip[] | null;
  loadError: string;
  onRetry: () => void;
  onPlan: () => void;
  onPlace: (id: string) => void;
  onRoute: (stops: RouteStop[]) => void;
  onShowMap: (placeId?: string) => void;
  focusedStop: { index: number } | null;
  onTripChange: (trip: Trip) => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}

const calendarDate = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeZone: "UTC" });
const dateLabel = (value: string) => calendarDate.format(new Date(value + "T00:00:00Z"));

function dates({ start_on: start, end_on: end }: TripDetails) {
  if (start && end && start !== end) return `${dateLabel(start)} — ${dateLabel(end)}`;
  return start ? dateLabel(start) : end ? `До ${dateLabel(end)}` : "";
}

function SavedItinerary({ trip, onPlace, onRoute, onShowMap, focusedStop, showError }: {
  trip: Trip;
  onPlace: Props["onPlace"];
  onRoute: Props["onRoute"];
  onShowMap: Props["onShowMap"];
  focusedStop: Props["focusedStop"];
  showError: Props["showError"];
}) {
  const [route, setRoute] = useState<TripRoute | null>(null);
  const [day, setDay] = useState(0);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<TripRoute>(`/trips/${trip.id}/route`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setRoute(result);
      setDay(currentTripDay(trip, result.itinerary.days.length));
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    });
    return () => controller.abort();
  }, [retry, showError, trip.id, trip.start_on, trip.end_on, trip.status]);

  const stops = useMemo(() => {
    if (!route) return [];
    const places = new Map(route.places.map((place) => [place.id, place]));
    return route.itinerary.days[day]?.stops.flatMap(({ place_id, name }, index) => {
      const place = place_id ? places.get(place_id) : undefined;
      return place ? [{ index, name, place }] : [];
    }) ?? [];
  }, [route, day]);
  useEffect(() => {
    onRoute(stops);
    return () => onRoute([]);
  }, [onRoute, stops]);

  if (error) return <div>
    <p className="notice" role="alert">{error}</p>
    <button className="light-button" type="button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
  </div>;
  if (!route) return <p className="empty" role="status">Загружаю маршрут…</p>;
  return <section className="trip-itinerary" aria-label="Маршрут по дням">
    <div className="trip-route-controls">
      {route.itinerary.days.length > 1 && <div className="trip-day-picker" role="group" aria-label="День маршрута">
        {route.itinerary.days.map((_, index) => <button className="light-button" key={index} type="button"
          aria-pressed={day === index} onClick={() => setDay(index)}>День {index + 1}</button>)}
      </div>}
      {stops.length > 0 && <button className="light-button" type="button" onClick={() => onShowMap()}>
        <MapPin size={16} /> Карта дня
      </button>}
    </div>
    <ItineraryDays itinerary={route.itinerary} dayIndex={day} focusedStop={focusedStop}
      turnId={trip.assistant_turn_id!}
      onPlace={(id) => stops.some(({ place }) => place.id === id) ? onShowMap(id) : onPlace(id)} />
  </section>;
}

export function TripsPanel({ trips, loadError, onRetry, onPlan, onPlace, onRoute, onShowMap, focusedStop, onTripChange, showError }: Props) {
  const [category, setCategory] = useState<TripStatus>("planned");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const active = trips?.find(({ id }) => id === activeId);
  const planned = category === "planned";
  const items = trips?.filter(({ status }) => status === category);
  const body = useContentEntrance<HTMLDivElement>(editing ? "form" : active?.id ?? category);

  function back() {
    if (editing) setEditing(false);
    else setActiveId(null);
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
          <button className="light-button" type="button" onClick={() => setEditing(true)} disabled={pending}><Pencil size={15} /> Изменить</button>
          <button className="light-button" type="button" onClick={moveTrip} disabled={pending}>
            {active.status === "planned" ? <><Check size={16} /> Завершить поездку</> : <><Undo2 size={16} /> Вернуть в планы</>}
          </button>
        </div>
        {active.assistant_turn_id && <SavedItinerary key={active.id} trip={active} onPlace={onPlace}
          onRoute={onRoute} onShowMap={onShowMap} focusedStop={focusedStop} showError={showError} />}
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
            <button type="button" onClick={() => setActiveId(trip.id)}>
              <span className="place-icon"><Luggage size={17} /></span>
              <span className="place-text"><strong>{trip.title}</strong>{dates(trip) && <small>{dates(trip)}</small>}</span>
              <ChevronRight size={16} />
            </button>
          </li>)}
        </ul> : !loadError && (trips ? <p className="empty">{planned ? "Пока нет запланированных поездок." : "Пока нет прошедших поездок."}</p> :
          <p className="empty" role="status">Загружаю поездки…</p>)}
      </>}
    </div>
  </>;
}
