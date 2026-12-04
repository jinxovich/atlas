import { Bus, Car, Footprints, MapPin, Plane, Route, Ship, TrainFront } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Itinerary, TransportLeg } from "./assistantApi";
import { scrollBehavior } from "./motion";
import { StopPhoto } from "./StopPhoto";

export const transportModes = {
  flight: { label: "Самолёт", icon: Plane },
  train: { label: "Поезд", icon: TrainFront },
  car: { label: "Автомобиль", icon: Car },
  bus: { label: "Автобус", icon: Bus },
  ferry: { label: "Переправа", icon: Ship },
  walk: { label: "Пешком", icon: Footprints },
  other: { label: "Переезд", icon: Route },
};

const scheduledModes = new Set(["flight", "train", "bus", "ferry"]);
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const distanceFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

function TransferCard({ leg }: { leg: TransportLeg }) {
  const { label, icon: Icon } = transportModes[leg.mode];
  const date = leg.departure_on && dateFormat.format(new Date(leg.departure_on));
  const minutes = leg.road && Math.max(1, Math.round(leg.road.time / 60));
  const roadTime = minutes && (minutes < 60
    ? `${minutes} мин`
    : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`);

  return <li className="assistant-transfer">
    <p className="assistant-transfer-mode"><Icon size={15} aria-hidden="true" /> {label}</p>
    <strong>{leg.origin} → {leg.destination}</strong>
    <p>{leg.detail}</p>
    {scheduledModes.has(leg.mode) && <p>
      {leg.schedule_on_date && date ? `Расписание на ${date}`
        : date ? `${date} · уточнить расписание` : "Уточнить расписание на дату поездки"}
    </p>}
    {leg.road && <p>
      ≈ {distanceFormat.format(leg.road.distance / 1000)} км · {roadTime} в движении
      {leg.road.ferry && " · есть паром"}
      {" · "}<a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a>
      {" / "}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
    </p>}
    {leg.crosses_border && <p>
      {leg.border_crossing ? `Пункт пропуска ${leg.border_crossing}` : "Пересечение границы"}
      {leg.mode === "car" && " · проверьте условия проезда для автомобиля"}
    </p>}
    <div className="assistant-transfer-links">
      {leg.source_url && <a className="assistant-map-link" href={leg.source_url}
        target="_blank" rel="noopener noreferrer">Источник</a>}
      {leg.road_url && <a className="assistant-map-link" href={leg.road_url}
        target="_blank" rel="noopener noreferrer">Дорога в Google Maps</a>}
    </div>
  </li>;
}

export function dayHeading(title: string, index: number) {
  const description = title.replace(/^\s*(?:день|day)\s+\d+(?:\s*[.:·—–-]\s*|\s+|$)/iu, "").trim();
  return `День ${index + 1}${description ? ` · ${description}` : ""}`;
}

export function ItineraryDays({ itinerary, turnId, onPlace, dayIndex: onlyDay, focusedStop }: {
  itinerary: Itinerary;
  turnId: string;
  onPlace: (id: string) => void;
  dayIndex?: number;
  focusedStop?: { index: number } | null;
}) {
  const stopCard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusedStop || !stopCard.current) return;
    stopCard.current.focus({ preventScroll: true });
    stopCard.current.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }, [focusedStop]);

  return <ol className="assistant-days">
    {itinerary.days.map((day, dayIndex) => (onlyDay === undefined || dayIndex === onlyDay) && <li key={dayIndex}>
      <h4>{dayHeading(day.title, dayIndex)}</h4>
      <ul>{day.stops.map((stop, stopIndex) => <li key={stopIndex}>
        {!!stop.transfers?.length && <ul aria-label="Переезды перед остановкой">
          {stop.transfers.map((leg, index) => <TransferCard key={index} leg={leg} />)}
        </ul>}
        <div ref={focusedStop?.index === stopIndex ? stopCard : undefined} tabIndex={focusedStop?.index === stopIndex ? -1 : undefined}>
          <strong>{onlyDay !== undefined && <span className="trip-stop-number">{stopIndex + 1}</span>}{stop.name}</strong>
          {stop.address && <p className="trip-stop-address">{stop.address}</p>}
          <p>{stop.detail}</p>
          {(stop.photo_title || stop.place_id) && <StopPhoto turnId={turnId}
            dayIndex={dayIndex} stopIndex={stopIndex} name={stop.name} />}
          {stop.place_id && <button className="assistant-map-link" type="button" onClick={() => onPlace(stop.place_id!)}>
            <MapPin size={14} /> На карте
          </button>}
        </div>
      </li>)}</ul>
    </li>)}
  </ol>;
}
