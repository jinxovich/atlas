import type { Place } from "./api";

export const travelCentre = "https://www.iatatravelcentre.com/";

export const entryStyles = {
  free: { label: "Без визы", color: "#6e9a74" },
  visa: { label: "Нужна виза", color: "#bd7165" },
  evisa: { label: "Электронная виза", color: "#798abf" },
  arrival: { label: "Виза по прибытии", color: "#d1a24e" },
  authorization: { label: "Электронное разрешение", color: "#a381a6" },
  unknown: { label: "Требует проверки", color: "#dedbd0" },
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
