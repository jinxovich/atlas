export type TripStatus = "planned" | "completed";

export interface TripDetails {
  title: string;
  start_on: string | null;
  end_on: string | null;
}

export interface Trip extends TripDetails {
  id: string;
  status: TripStatus;
  assistant_turn_id: string | null;
}
import type { Place } from "./api";
import type { Itinerary } from "./assistantApi";


export interface TripRoute {
  itinerary: Itinerary;
  places: Place[];
}

export interface RouteStop {
  index: number;
  name: string;
  place: Place;
}

export function currentTripDay(trip: Trip, dayCount: number) {
  if (trip.status !== "planned" || !trip.start_on) return 0;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  if (trip.end_on && today > Date.parse(trip.end_on)) return 0;
  const index = (today - Date.parse(trip.start_on)) / 86_400_000;
  return index >= 0 && index < dayCount ? index : 0;
}
