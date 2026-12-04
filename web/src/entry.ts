import type { Place } from "./api";

export const travelCentre = "https://www.iatatravelcentre.com/";

export const entryStyles = {
  free: { label: "Без визы", color: "#2d8659", reference: "#45936c" },
  visa: { label: "Нужна виза", color: "#c45c5c", reference: "#cc7474" },
  evisa: { label: "Электронная виза", color: "#c47d2e", reference: "#cb904c" },
  arrival: { label: "Виза по прибытии", color: "#3a7fc1", reference: "#548fc8" },
  authorization: { label: "Электронное разрешение", color: "#7c6bb5", reference: "#8e80c0" },
  domestic: { label: "Внутренняя поездка", color: "#6898ba", reference: "#7fa6c3" },
  unknown: { label: "Требует проверки", color: "#fcfaff", reference: "#fcfaff" },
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
  source_date: string;
  verified: boolean;
}

export interface EntryGuide {
  passport: string;
  checked_on: string | null;
  reference_on: string | null;
  rules: DestinationRule[];
  travel_centre: string;
}

export interface PassportCountry {
  code: string;
  name: string;
}

export function entryColor(rule: DestinationRule) {
  return entryStyles[rule.mode][rule.verified ? "color" : "reference"];
}
