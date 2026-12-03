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
