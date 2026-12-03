import type { Place } from "./api";

export const travelCentre = "https://www.iatatravelcentre.com/";

export const entryStyles = {
  free: { label: "Без визы", color: "#b394ec" },
  visa: { label: "Нужна виза", color: "#eba274" },
  evisa: { label: "Электронная виза", color: "#d9c9f3" },
  arrival: { label: "Виза по прибытии", color: "#8864be" },
  authorization: { label: "Электронное разрешение", color: "#564471" },
  unknown: { label: "Требует проверки", color: "#fcfaff" },
};

export type EntryMode = Exclude<keyof typeof entryStyles, "unknown">;

export interface DestinationRule {
  country: Place;
  country_id: string;
  mode: EntryMode;
  stay: string | null;
  summary: string;
  sources: { label: string; url: string }[];
  valid_from: string | null;
  valid_through: string | null;
}

export interface EntryGuide {
  passport: string;
  checked_on: string | null;
  rules: DestinationRule[];
  travel_centre: string;
}
