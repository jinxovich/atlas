import type { Place } from "./api";

export const travelCentre = "https://www.iatatravelcentre.com/";

export const entryStyles = {
  free: { label: "Без визы", color: "#b394ec", reference: "#dcccfa" },
  visa: { label: "Нужна виза", color: "#eba274", reference: "#f6d5bd" },
  evisa: { label: "Электронная виза", color: "#d9c9f3", reference: "#eee5f9" },
  arrival: { label: "Виза по прибытии", color: "#8864be", reference: "#c2aedf" },
  authorization: { label: "Электронное разрешение", color: "#564471", reference: "#ab9abc" },
  domestic: { label: "Внутренняя поездка", color: "#a5c7bf", reference: "#d5e7e2" },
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
