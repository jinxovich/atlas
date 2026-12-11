import { ArrowLeft, ArrowRight, ArrowUpRight, Plane, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, placeCountryName, placeName, type Place } from "./api";
import { SelectField } from "./SelectField";

const adultOptions = Array.from({ length: 9 }, (_, index) => {
  const count = String(index + 1);
  return { value: count, label: count };
});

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

interface FlightOffer {
  origin: string;
  destination: string;
  departure_at: string;
  return_at: string | null;
  price: number;
  airline: string | null;
  flight_number: string | null;
  transfers: number | null;
  return_transfers: number | null;
  duration_to: number | null;
  duration_back: number | null;
  search_url: string | null;
}

export interface FlightResults {
  status: "offers" | "empty" | "unconfigured" | "unavailable";
  offers: FlightOffer[];
  currency: string;
  partial: boolean;
  alternatives: { airport: string; url: string }[];
}

export interface FlightComparison {
  recommended: number | null;
  cheapest: number | null;
  fastest: number | null;
}

interface CompletedSearch {
  key: string;
  result: FlightResults;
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
          const next = event.target.value;
          if (next.trim() !== search) {
            setAirports(null);
            setError("");
          }
          setQuery(next);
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

function transfers(stops: number | null) {
  if (stops === null) return "";
  const stopWord = { one: "пересадка", few: "пересадки", many: "пересадок", other: "пересадки" };
  return stops ? stops + " " + stopWord[plurals.select(stops) as keyof typeof stopWord] : "Прямой";
}

function OfferCard({ offer, price, labels }: { offer: FlightOffer; price: string; labels: string[] }) {
  const directions = [{ label: "Туда", date: offer.departure_at, minutes: offer.duration_to, stops: offer.transfers }];
  if (offer.return_at) {
    directions.push({ label: "Обратно", date: offer.return_at, minutes: offer.duration_back, stops: offer.return_transfers });
  }
  const flight = [offer.airline, offer.flight_number].filter(Boolean).join(" ");
  return <article className="flight-offer">
    {labels.length > 0 && <strong className="field-label flight-offer-label">{labels.join(" · ")}</strong>}
    <div className="flight-offer-heading">
      <strong>{offer.origin}<ArrowRight size={14} aria-hidden="true" />{offer.destination}</strong>
      <strong>{price}</strong>
    </div>
    {directions.map(({ label, date, minutes, stops }) => {
      const details = [minutes ? duration(minutes) : "", transfers(stops)].filter(Boolean);
      return <div key={label} className="flight-offer-times">
        <span>{label} · {day(date)}, {time(date)}</span>
        {details.length > 0 && <span>{details.join(" · ")}</span>}
      </div>;
    })}
    {flight && <p>Рейс {flight}</p>}
    {offer.search_url && <a className="travel-link flight-price-link" href={offer.search_url} target="_blank" rel="noreferrer">
      Проверить цену в Aviasales <ArrowUpRight size={15} />
    </a>}
  </article>;
}

export function FlightResultsPanel({ result, origin, comparison }: {
  result: FlightResults;
  origin?: string;
  comparison?: FlightComparison | null;
}) {
  const pricedAirports = new Set(result.offers.filter((offer) => offer.search_url).map(({ destination }) => destination));
  const extraLinks = result.alternatives.filter(({ airport }) => !pricedAirports.has(airport));
  const prices = new Intl.NumberFormat("ru", {
    style: "currency", currency: result.currency, maximumFractionDigits: 0,
  });

  return <div className="flight-results">
    {result.status === "offers" ? <>
      <div className="flight-result-title">
        <h2>Недавно найденные цены</h2>
        <span>Aviasales</span>
      </div>
      <p className="empty">Цены за один билет из поисков за последние 48 часов.</p>
      {comparison?.recommended === null && <p className="empty">По найденным данным нет рекомендации под твои условия.</p>}
      {result.offers.map((offer, index) => {
        const labels = [
          comparison?.recommended === index ? "Рекомендация" : "",
          result.offers.length > 1 && comparison?.cheapest === index ? "Самый дешёвый" : "",
          result.offers.length > 1 && comparison?.fastest === index ? "Самый быстрый" : "",
        ].filter(Boolean);
        return <OfferCard key={index} offer={offer} price={prices.format(offer.price)} labels={labels} />;
      })}
    </> : <p className="empty" role="status">
      {result.status === "empty" ? "Свежих цен на эти даты пока нет." :
        result.status === "unavailable" ? "Не удалось получить цены Aviasales." :
        result.alternatives.length ? "Маршрут готов. Варианты можно посмотреть в Aviasales." :
          "Для ссылки поиска Aviasales укажи даты в пределах ближайшего года."}
    </p>}
    {result.partial && <p className="empty" role="status">Часть вариантов Aviasales не удалось проверить.</p>}
    {extraLinks.length > 0 && <div className="flight-alternatives">
      <span className="field-label">Посмотреть в Aviasales</span>
      {extraLinks.map(({ airport, url }) => <a href={url} key={airport} target="_blank" rel="noreferrer">
        {origin} → {airport} <ArrowUpRight size={14} />
      </a>)}
    </div>}
  </div>;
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
  const result = search?.key === key ? search.result : null;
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

  async function findFlights() {
    if (!origin || !departure || !current?.airports.length || waiting) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setSearchError("");
    setSearch(null);
    try {
      const data = await api<FlightResults>("/flights/prices", {
        method: "POST",
        body: key,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setSearch({ key, result: data });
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

  return <section className="flight-panel" aria-label="Поиск перелётов">
    <div className="panel-head flight-head">
      <button className="light-button back" type="button" onClick={onBack}><ArrowLeft size={16} /> К месту</button>
      <h1>Перелёты</h1>
      <p className="entry-scope">{["Куда", placeName(destination), placeCountryName(destination)].filter(Boolean).join(" · ")}</p>
    </div>
    <div className="detail">
      {loadError && <p role="alert" className="notice">{loadError}</p>}
      {!current && !loadError && <p role="status" className="empty">Ищу аэропорты назначения…</p>}
      {current?.airports.length === 0 && <p className="empty">
        Для этого направления в каталоге нет аэропортов с регулярными рейсами.
      </p>}
      {current && current.airports.length > 0 && <form className="flight-form" onSubmit={submit}>
        <AirportSearch value={origin} onChange={onOrigin} showError={showError} />
        <SelectField label="Аэропорт назначения" value={chosenAirport?.id ?? ""} onChange={setArrival}
          searchable={current.airports.length > 8} disabled={current.airports.length === 1}
          options={[{ value: "", label: current.airports.length === 1 ? current.airports[0].code + " · " + current.airports[0].name :
            (destination.kind === "country" ? "Основные аэропорты" : "Ближайшие аэропорты") + " · " +
            current.airports.slice(0, current.search_airports).map(({ code }) => code).join(", ") },
          ...(current.airports.length > 1 ? current.airports.map(({ id, code, name, distance_km }) => ({
            value: id, label: code + " · " + name + (distance_km === null ? "" : " · " + distance_km + " км"),
          })) : [])]} />
        <div className="flight-dates">
          <label>Вылет<input type="date" value={departure} min={today} required
            onChange={(event) => setDeparture(event.target.value)} /></label>
          <label>Обратно <small>по желанию</small><input type="date" value={returnDate} min={departure || today}
            onChange={(event) => setReturnDate(event.target.value)} /></label>
        </div>
        <div className="flight-passengers">
          <SelectField label="Взрослых" value={String(adults)} options={adultOptions} onChange={(value) => setAdults(Number(value))} />
        </div>
        <button className="primary" type="submit" disabled={!origin || waiting}>
          <Plane size={17} />{current.provider_enabled ? "Найти цены" : "Подготовить поиск"}
        </button>
      </form>}
      {searchError && <p role="alert" className="notice flight-notice">{searchError}</p>}
      {waiting && <p role="status" className="empty">Ищу цены Aviasales…</p>}
      {result && !waiting && <FlightResultsPanel result={result} origin={origin?.code} />}
    </div>
  </section>;
}
