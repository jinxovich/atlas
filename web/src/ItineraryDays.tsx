import { MapPin } from "lucide-react";
import type { Itinerary } from "./assistantApi";
import { StopPhoto } from "./StopPhoto";

export function ItineraryDays({ itinerary, turnId, onPlace }: {
  itinerary: Itinerary;
  turnId: string;
  onPlace: (id: string) => void;
}) {
  return <ol className="assistant-days">
    {itinerary.days.map((day, dayIndex) => <li key={dayIndex}>
      <h4>День {dayIndex + 1} · {day.title}</h4>
      <ul>{day.stops.map((stop, stopIndex) => <li key={stopIndex}>
        <strong>{stop.name}</strong>
        <p>{stop.detail}</p>
        {(stop.photo_title || stop.place_id) && <StopPhoto turnId={turnId}
          dayIndex={dayIndex} stopIndex={stopIndex} name={stop.name} />}
        {stop.place_id && <button className="assistant-map-link" type="button" onClick={() => onPlace(stop.place_id!)}>
          <MapPin size={14} /> На карте
        </button>}
      </li>)}</ul>
    </li>)}
  </ol>;
}
