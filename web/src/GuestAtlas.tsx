import { LogIn } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AtlasHeader, type AtlasView } from "./AtlasChrome";
import { AtlasMap } from "./AtlasMap";
import { EntryPanel } from "./EntryPanel";
import { api, placeName, type Place } from "./api";
import type { DestinationRule, EntryGuide, PassportCountry } from "./entry";
import { scrollBehavior } from "./motion";

interface GuestEntryGuide extends EntryGuide {
  countries: Place[];
  passports: PassportCountry[];
}

const noEntryRules: DestinationRule[] = [];

function searchKey(value: string) {
  return value.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
}

export default function GuestAtlas({ onLogin }: { onLogin: () => void }) {
  const [view, setView] = useState<AtlasView>("places");
  const [data, setData] = useState<GuestEntryGuide | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [passport, setPassport] = useState("RU");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLElement>(null);
  const entryOpen = view === "entry";

  useEffect(() => {
    if (!entryOpen || data) return;
    const controller = new AbortController();
    setError("");
    api<GuestEntryGuide>("/entry/guest", { signal: controller.signal, credentials: "omit" })
      .then((guide) => { if (!controller.signal.aborted) setData(guide); })
      .catch(() => { if (!controller.signal.aborted) setError("Не удалось загрузить условия въезда."); });
    return () => controller.abort();
  }, [entryOpen, data, retry]);

  const destinations = useMemo(() => {
    const places = new Map(data?.countries.map((place) => [place.id, place]));
    for (const { country } of data?.rules ?? []) places.set(country.id, country);
    return places;
  }, [data]);
  const selected = selectedId ? destinations.get(selectedId) ?? null : null;

  useEffect(() => {
    if (!selected) return;
    if (window.matchMedia("(max-width: 760px)").matches) {
      panel.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    } else panel.current?.scrollTo(0, 0);
  }, [selected]);

  const guide = !data || passport === data.passport ? data : {
    passport, checked_on: null, reference_on: null, rules: noEntryRules, travel_centre: data.travel_centre,
  };
  const search = searchKey(query);
  const results = search ? [...destinations.values()]
    .filter((place) => [place.name, place.name_local, place.code, place.id.split(":")[1]]
      .some((value) => value && searchKey(value).includes(search)))
    .sort((a, b) => placeName(a).localeCompare(placeName(b), "ru")) : [];

  function changeView(next: AtlasView) {
    if (next === view) return;
    setSelectedId(null);
    setView(next);
    window.scrollTo(0, 0);
  }

  function pick(id: string) {
    setSelectedId(id);
    setView("entry");
  }

  return <main className="dashboard">
    <AtlasHeader guest view={view} onChange={changeView}>
      <button type="button" className="profile-button" onClick={onLogin}><LogIn size={17} /> Войти</button>
    </AtlasHeader>
    <div className={entryOpen ? "workspace" : "workspace guest-map"}>
      {entryOpen && <aside className="side-panel" aria-label="Условия въезда" ref={panel}>
        <EntryPanel passport={passport} profilePassport={false} onPassport={setPassport}
          passportCountries={data?.passports ?? null}
          guide={guide} guideError={error} onRetry={() => setRetry((version) => version + 1)}
          selected={selected} onChoose={(place) => pick(place.id)} onBack={() => setSelectedId(null)}
          query={query} onQuery={setQuery} results={results} searching={!data && !error} />
      </aside>}
      <AtlasMap selected={selected} onPick={pick} entryRules={entryOpen ? guide?.rules ?? noEntryRules : undefined} />
    </div>
  </main>;
}
