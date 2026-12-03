import { ArrowLeft, ArrowRight, ArrowUpRight, Plane, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, placeName, type Place } from "./api";

export interface FlightAirport {
  id: string;
  name: string;
  code: string;
  distance_km: number | null;
}

interface DestinationAirports {
  airports: FlightAirport[];
  search_airports: number;
  provider_enabled: boolean;
}

interface AirportTime { id: string; time: string }

interface FlightLeg {
  departure_airport: AirportTime;
  arrival_airport: AirportTime;
  airline: string;
  flight_number: string;
}

interface FlightOffer {
  flights: FlightLeg[];
  total_duration: number;
  price: number;
  departure_token: string | null;
}

interface FlightResults {
  status: "offers" | "empty" | "unconfigured" | "unavailable";
  offers: FlightOffer[];
  currency: string;
  google_flights: string | null;
  alternatives: { airport: string; url: string }[];
}

interface CompletedSearch {
  key: string;
  outward: FlightResults;
  inward?: { outbound: FlightOffer; result: FlightResults };
}

type ShowError = (error: unknown, display: (message: string) => void) => void;

interface Props {
  destination: Place;
  origin: FlightAirport | null;
  onOrigin: (airport: FlightAirport | null) => void;
  onBack: () => void;
  showError: ShowError;
}

function AirportSearch({ value, onChange, showError }: {
  value: FlightAirport | null;
  onChange: (airport: FlightAirport | null) => void;
  showError: ShowError;
}) {
  const [query, setQuery] = useState("");
  const [airports, setAirports] = useState<FlightAirport[] | null>(null);
  const [error, setError] = useState("");
  const search = query.trim();

  useEffect(() => {
    if (value || search.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const found = await api<FlightAirport[]>("/flights/airports?q=" + encodeURIComponent(search), {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setAirports(found);
      } catch (error) {
        if (!controller.signal.aborted) showError(error, setError);
      }
    }, 170);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value, search, showError]);

  if (value) return <div className="flight-origin">
    <span className="field-label">Откуда</span>
    <div className="flight-origin-selection">
      <strong>{value.code}</strong><span>{value.name}</span>
      <button className="icon-button" aria-label="Сменить аэропорт вылета" type="button" onClick={() => {
        setQuery("");
        setAirports(null);
        onChange(null);
      }}><X size={17} /></button>
    </div>
  </div>;

  return <div className="flight-origin">
    <label htmlFor="flight-origin">Откуда</label>
    <div className="search-box">
      <Search size={16} aria-hidden="true" />
      <input id="flight-origin" value={query} maxLength={100}
        placeholder="Город или код аэропорта" autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setAirports(null);
          setError("");
        }} />
    </div>
    {error && <p className="empty" role="alert">{error}</p>}
    {search.length >= 2 && !error && (
      airports === null ? <p className="empty" role="status">Ищу аэропорты…</p> :
      airports.length === 0 ? <p className="empty" role="status">Аэропорты не найдены.</p> :
      <ul className="flight-airports">
        {airports.map((airport) => <li key={airport.id}>
          <button type="button" onClick={() => onChange(airport)}>
            <strong>{airport.code}</strong><span>{airport.name}</span>
          </button>
        </li>)}
      </ul>
    )}
  </div>;
}

const dayFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short", timeZone: "UTC" });
const plurals = new Intl.PluralRules("ru");
const time = (value: string) => value.slice(11, 16);
const day = (value: string) => dayFormat.format(new Date(value.slice(0, 10) + "T00:00:00Z"));
function duration(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours ? hours + " ч" : "", minutes ? minutes + " мин" : ""].filter(Boolean).join(" ");
}

function OfferCard({ offer, price, onReturn }: { offer: FlightOffer; price: string; onReturn?: () => void }) {
  const first = offer.flights[0].departure_airport;
  const last = offer.flights[offer.flights.length - 1].arrival_airport;
  const stops = offer.flights.length - 1;
  const stopWord = { one: "пересадка", few: "пересадки", many: "пересадок", other: "пересадки" };
  const transfers = stops ? stops + " " + stopWord[plurals.select(stops) as keyof typeof stopWord] : "Прямой";
  return <article className="flight-offer">
    <div className="flight-offer-heading">
      <strong>{first.id}<ArrowRight size={14} aria-hidden="true" />{last.id}</strong>
      <strong>{price}</strong>
    </div>
    <div className="flight-offer-times">
      <span>{day(first.time)}, {time(first.time)}</span><span>{day(last.time)}, {time(last.time)}</span>
    </div>
    <p>{duration(offer.total_duration)} · {transfers} · {[...new Set(offer.flights.map(({ airline }) => airline))].join(", ")}</p>
    {offer.flights.length > 1 && <details>
      <summary>Сегменты перелёта</summary>
      <ul>{offer.flights.map((leg, index) => <li key={index}>
        {leg.departure_airport.id} {time(leg.departure_airport.time)} → {leg.arrival_airport.id} {time(leg.arrival_airport.time)}
        {leg.flight_number && " · " + leg.flight_number}
      </li>)}</ul>
    </details>}
    {onReturn && <button className="light-button" type="button" onClick={onReturn}>
      Обратные рейсы <ArrowRight size={15} />
    </button>}
  </article>;
}

export function FlightsPanel({ destination, origin, onOrigin, onBack, showError }: Props) {
  const [destinations, setDestinations] = useState<(DestinationAirports & { id: string }) | null>(null);
  const [loadError, setLoadError] = useState("");
  const [arrival, setArrival] = useState("");
  const [departure, setDeparture] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [adults, setAdults] = useState(1);
  const [search, setSearch] = useState<CompletedSearch | null>(null);
  const [searchError, setSearchError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const request = useRef<AbortController | null>(null);
  const current = destinations?.id === destination.id ? destinations : null;
  const chosenAirport = current?.airports.find((airport) => airport.id === arrival);
  const values = {
    origin_id: origin?.id,
    destination_id: destination.id,
    airport_id: chosenAirport?.id || null,
    departure,
    return_on: returnDate || null,
    adults,
  };
  const key = JSON.stringify(values);
  const completed = search?.key === key ? search : null;
  const result = completed?.inward?.result ?? completed?.outward;
  const today = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    setArrival("");
    api<DestinationAirports>("/flights/destinations/" + encodeURIComponent(destination.id), {
      signal: controller.signal,
    }).then((data) => {
      if (!controller.signal.aborted) setDestinations({ ...data, id: destination.id });
    }).catch((error) => {
      if (!controller.signal.aborted) showError(error, setLoadError);
    });
    return () => controller.abort();
  }, [destination.id, showError]);

  useEffect(() => {
    setWaiting(false);
    setSearchError("");
    return () => request.current?.abort();
  }, [key]);

  async function findFlights(outbound?: FlightOffer) {
    if (!origin || !departure || !current?.airports.length || waiting) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setSearchError("");
    if (!outbound) setSearch(null);
    try {
      const data = await api<FlightResults>("/flights/search", {
        method: "POST",
        body: JSON.stringify({ ...values, departure_token: outbound?.departure_token ?? null }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (outbound && completed) {
        setSearch({ ...completed, inward: { outbound, result: data } });
      } else {
        setSearch({ key, outward: data });
      }
    } catch (error) {
      if (!controller.signal.aborted) showError(error, setSearchError);
    } finally {
      if (!controller.signal.aborted) setWaiting(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void findFlights();
  }

  const price = (amount: number) => new Intl.NumberFormat("ru", {
    style: "currency", currency: result?.currency ?? "RUB", maximumFractionDigits: 0,
  }).format(amount);

  return <section className="flight-panel" aria-label="Поиск перелётов">
    <div className="panel-head flight-head">
      <button className="light-button back" type="button" onClick={onBack}><ArrowLeft size={16} /> К месту</button>
      <h1>Перелёты</h1>
      <p className="entry-scope">Куда · {placeName(destination)}</p>
    </div>
    <div className="detail">
      {loadError && <p role="alert" className="notice">{loadError}</p>}
      {!current && !loadError && <p role="status" className="empty">Ищу аэропорты назначения…</p>}
      {current?.airports.length === 0 && <p className="empty">
        Для этого направления в каталоге нет аэропортов с регулярными рейсами.
      </p>}
      {current && current.airports.length > 0 && <form className="flight-form" onSubmit={submit}>
        <AirportSearch value={origin} onChange={onOrigin} showError={showError} />
        <label>Аэропорт назначения
          <select value={chosenAirport?.id ?? ""} onChange={(event) => setArrival(event.target.value)}>
            <option value="">{current.airports.length === 1 ? current.airports[0].code + " · " + current.airports[0].name :
              (destination.kind === "country" ? "Основные аэропорты" : "Ближайшие аэропорты") + " · " +
              current.airports.slice(0, current.search_airports).map(({ code }) => code).join(", ")}</option>
            {current.airports.length > 1 && current.airports.map((airport) => <option value={airport.id} key={airport.id}>
              {airport.code} · {airport.name}{airport.distance_km !== null ? " · " + airport.distance_km + " км" : ""}
            </option>)}
          </select>
        </label>
        <div className="flight-dates">
          <label>Вылет<input type="date" value={departure} min={today} required
            onChange={(event) => setDeparture(event.target.value)} /></label>
          <label>Обратно <small>по желанию</small><input type="date" value={returnDate} min={departure || today}
            onChange={(event) => setReturnDate(event.target.value)} /></label>
        </div>
        <label className="flight-passengers">Взрослых
          <select value={adults} onChange={(event) => setAdults(Number(event.target.value))}>
            {Array.from({ length: 9 }, (_, index) => index + 1).map((count) => <option key={count}>{count}</option>)}
          </select>
        </label>
        <button className="primary" type="submit" disabled={!origin || waiting}>
          <Plane size={17} />{current.provider_enabled ? "Найти перелёты" : "Подготовить поиск"}
        </button>
      </form>}
      {searchError && <p role="alert" className="notice flight-notice">{searchError}</p>}
      {waiting && <p role="status" className="empty">Ищу перелёты…</p>}
      {result && !waiting && <div className="flight-results">
        {completed?.inward && <button className="light-button" type="button"
          onClick={() => setSearch({ key: completed.key, outward: completed.outward })}>
          <ArrowLeft size={16} /> К рейсам туда
        </button>}
        {result.status === "offers" ? <>
          <div className="flight-result-title">
            <h2>{completed?.inward ? "Обратные рейсы" : "Варианты перелёта"}</h2>
            <span>Google Flights</span>
          </div>
          {completed?.inward && <p className="empty">
            Вылет туда · {completed.inward.outbound.flights[0].departure_airport.id}{" "}
            {day(completed.inward.outbound.flights[0].departure_airport.time)},{" "}
            {time(completed.inward.outbound.flights[0].departure_airport.time)}
          </p>}
          {returnDate && !completed?.inward && <p className="empty">Цены от указанной суммы за маршрут туда и обратно.</p>}
          {result.offers.map((offer, index) => <OfferCard key={index} offer={offer}
            price={(returnDate && !completed?.inward ? "от " : "") + price(offer.price)}
            onReturn={returnDate && !completed?.inward && offer.departure_token ? () => { void findFlights(offer); } : undefined} />)}
        </> : <p className="empty" role="status">
          {result.status === "empty" ? "На эти даты варианты не найдены." :
            result.status === "unavailable" ? "Google Flights сейчас недоступен." :
            result.alternatives.length ? "Маршрут готов. Варианты можно посмотреть в Aviasales." :
              "Для поиска на эти даты требуется подключение Google Flights."}
        </p>}
        {result.google_flights && <a className="travel-link" href={result.google_flights} target="_blank" rel="noreferrer">
          Открыть в Google Flights <ArrowUpRight size={15} />
        </a>}
        {result.alternatives.length > 0 && <div className="flight-alternatives">
          <span className="field-label">Посмотреть в Aviasales</span>
          {result.alternatives.map(({ airport, url }) => <a href={url} key={airport} target="_blank" rel="noreferrer">
            {origin?.code} → {airport} <ArrowUpRight size={14} />
          </a>)}
        </div>}
      </div>}
    </div>
  </section>;
}
