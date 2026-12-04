import { Flag, Layers3, MapPin, Plane } from "lucide-react";
import type { Place } from "./api";

const flags = import.meta.glob<string>("/node_modules/flag-icons/flags/4x3/*.svg", {
  eager: true, import: "default", query: "?url&no-inline",
});

export const kinds = {
  country: { label: "Страны", singular: "Страна", icon: Flag },
  region: { label: "Регионы", singular: "Регион", icon: Layers3 },
  city: { label: "Города", singular: "Город", icon: MapPin },
  airport: { label: "Аэропорты", singular: "Аэропорт", icon: Plane },
};

export function CountryFlag({ code }: { code: string | null }) {
  const src = code && flags[`/node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`];
  return <span className="country-flag" aria-hidden="true">
    {src ? <img src={src} alt="" draggable={false} /> : <Flag size={17} />}
  </span>;
}

export function PlaceIcon({ place }: { place: Place }) {
  const Icon = kinds[place.kind].icon;
  return <span className={"place-icon " + place.kind} aria-hidden="true">
    {place.kind === "country" ? <CountryFlag code={place.code} /> : <Icon size={17} />}
  </span>;
}
