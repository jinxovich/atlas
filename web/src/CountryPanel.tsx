import { ArrowLeft, Bookmark, CalendarDays, Check, Flag, Plane, Search, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, placeName, type Journal, type Kind, type Place } from "./api";
import { CountryFlag, kinds, PlaceIcon } from "./PlaceIcon";
import { SelectField } from "./SelectField";
import "./CountryPanel.css";

type CountryPlaceKind = Exclude<Kind, "country">;

export interface CountryBrowse {
  country: Place;
  kind: CountryPlaceKind;
  query: string;
}

interface CountryPlacesPage {
  items: { place: Place; region_name: string | null }[];
  total: number;
}

const countryKinds = ["city", "region", "airport"] as const;
const placeholders = { city: "Название города", region: "Название региона", airport: "Название или код аэропорта" };
const numbers = new Intl.NumberFormat("ru");
const regionNames = new Intl.Collator("ru");

interface PlaceListProps {
  browse: CountryBrowse;
  regionId: string;
  visited: Set<string>;
  marked: Set<string>;
  count: number;
  pending: boolean;
  onPick: (place: Place) => void;
  onMark: (id: string, marked: boolean) => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}

interface RegionFilterProps extends Pick<PlaceListProps, "showError"> {
  countryId: string;
  value: string;
  onChange: (value: string) => void;
}

function CountryRegionFilter({ countryId, value, onChange, showError }: RegionFilterProps) {
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<{ id: string; name: string }[]>(`/places/${encodeURIComponent(countryId)}/regions`, { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setRegions(items.sort((a, b) => regionNames.compare(a.name, b.name)));
      })
      .catch((failure) => { if (!controller.signal.aborted) showError(failure, setError); });
    return () => controller.abort();
  }, [countryId, retry, showError]);

  if (error) return <div className="country-load-error" role="alert">
    <p>{error}</p>
    <button type="button" className="light-button" onClick={() => setRetry((current) => current + 1)}>Повторить загрузку регионов</button>
  </div>;
  if (!regions.length) return null;

  return <div className="country-region-filter">
    <SelectField label="Регион" value={value} onChange={onChange} searchable={regions.length > 8}
      options={[{ value: "", label: "Все регионы" }, ...regions.map(({ id, name }) => ({ value: id, label: name }))]} />
  </div>;
}

function CountryPlaceList({ browse, regionId, visited, marked, count, pending, onPick, onMark, showError }: PlaceListProps) {
  const { country: { id }, kind, query } = browse;
  const [page, setPage] = useState<CountryPlacesPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams({ kind, q: query, offset: String(offset) });
      if (regionId) params.set("region_id", regionId);
      try {
        const next = await api<CountryPlacesPage>(`/places/${encodeURIComponent(id)}/children?${params}`, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setPage((current) => ({ total: next.total, items: [...(offset ? current?.items ?? [] : []), ...next.items] }));
        }
      } catch (failure) {
        if (!controller.signal.aborted) showError(failure, setError);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, !offset && query ? 160 : 0);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [id, kind, query, regionId, offset, retry, showError]);

  return <>
    {!!page?.total && !query && <div className="country-progress">
      <span>Посещено <strong>{numbers.format(count)} из {numbers.format(page.total)}</strong></span>
      <progress aria-label="Доля посещённых мест" value={count} max={page.total} />
    </div>}
    {!!page?.items.length && <ul className="country-list" aria-label={kinds[kind].label}>
      {page.items.map(({ place, region_name: regionName }) => {
        const isMarked = marked.has(place.id);
        const isVisited = visited.has(place.id);
        const name = placeName(place);
        const action = isMarked ? "Снять отметку" : isVisited ? "Отметить отдельно" : "Отметить посещение";
        const subtitle = [place.kind === "airport" ? place.code : null, regionName !== name ? regionName : null]
          .filter(Boolean).join(" · ");
        return <li key={place.id}>
          <button type="button" className="country-place" onClick={() => onPick(place)}>
            <PlaceIcon place={place} />
            <span className="place-text"><strong>{name}</strong>{subtitle && <small>{subtitle}</small>}</span>
          </button>
          <button type="button" className="country-mark" data-marked={isMarked} data-visited={isVisited}
            aria-label={`${action} — ${name}`} title={action} disabled={pending} onClick={() => onMark(place.id, isMarked)}>
            {isVisited ? <Check size={18} /> : <Flag size={16} />}
          </button>
        </li>;
      })}
    </ul>}
    {error ? <div className="country-load-error" role="alert">
      <p>{error}</p>
      <button type="button" className="light-button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
    </div> : loading ? <p className="empty" role="status">{query ? "Ищу места…" : "Загружаю список…"}</p>
      : page && (page.total === 0
        ? <p className="empty">{query || regionId ? "Подходящих мест нет." : "В каталоге пока нет мест этого типа."}</p>
        : page.items.length < page.total && <button type="button" className="secondary country-more"
          onClick={() => setOffset(page.items.length)}>Показать ещё</button>)}
  </>;
}

interface Props extends Pick<PlaceListProps, "browse" | "pending" | "onPick" | "onMark" | "showError"> {
  journal: Journal;
  onBrowseChange: (kind: CountryPlaceKind, query: string) => void;
  onBack: () => void;
  backLabel: string;
  onFlights: () => void;
  bookmarked: boolean;
  onBookmark: (id: string) => void;
  visits: ReactNode;
}

export function CountryPanel({ browse, journal, pending, onBrowseChange, onBack, backLabel, onFlights, onPick,
  onMark, bookmarked, onBookmark, showError, visits }: Props) {
  const { country, kind, query } = browse;
  const [visitsOpen, setVisitsOpen] = useState(false);
  const [regionId, setRegionId] = useState("");
  const selectedRegion = kind === "region" ? "" : regionId;
  const visited = new Set(journal.visited_ids);
  const marked = new Set<string>();
  const counts = { city: 0, region: 0, airport: 0 };
  let visitedInRegion = 0;
  for (const entry of journal.entries) {
    const { place } = entry;
    if (entry.marked) marked.add(place.id);
    if (place.atlas_listed !== false && place.kind !== "country" && place.country_id === country.id) {
      counts[place.kind] += 1;
      if (selectedRegion && place.kind === kind && place.region_id === selectedRegion) visitedInRegion += 1;
    }
  }
  const isMarked = marked.has(country.id);
  const isVisited = visited.has(country.id);
  const search = query.trim();

  return <section className="country-panel">
    <header className="country-header">
      <button type="button" className="light-button country-back" onClick={onBack}><ArrowLeft size={16} />{backLabel}</button>
      <div className="country-heading">
        <div className="country-title">
          <CountryFlag code={country.code} />
          <h1 title={placeName(country)}>{placeName(country)}</h1>
        </div>
        <div className="country-actions">
          <button type="button" className="icon-button bookmark-toggle" aria-label="Хочу сюда" title="Хочу сюда"
            aria-pressed={bookmarked} disabled={pending} onClick={() => onBookmark(country.id)}>
            <Bookmark size={18} fill={bookmarked ? "currentColor" : "none"} />
          </button>
          <button type="button" className="icon-button" aria-label="Визиты" title="Визиты" aria-expanded={visitsOpen}
            aria-controls="country-visits" onClick={() => setVisitsOpen((value) => !value)}><CalendarDays size={18} /></button>
          <button type="button" className="icon-button" aria-label="Авиабилеты" title="Авиабилеты" onClick={onFlights}><Plane size={18} /></button>
        </div>
      </div>
      <button type="button" className="country-status" data-visited={isVisited} disabled={pending} aria-pressed={isMarked}
        title={isMarked ? "Снять отметку" : undefined} onClick={() => onMark(country.id, isMarked)}>
        {isVisited ? <Check size={19} /> : <Flag size={17} />}
        {isMarked ? "Посещено" : isVisited ? "Посещено · Отметить отдельно" : "Отметить посещение"}
      </button>
      <div id="country-visits" hidden={!visitsOpen}>{visits}</div>
    </header>
    <div className="country-tabs" role="group" aria-label="Места страны">
      {countryKinds.map((group) => <button key={group} type="button" aria-pressed={kind === group}
        onClick={() => { if (group !== kind) onBrowseChange(group, ""); }}>
        {kinds[group].label}
        {counts[group] > 0 && <span aria-label={`посещено ${counts[group]}`}>{counts[group]}</span>}
      </button>)}
    </div>
    <label className="search-box country-search">
      <Search size={17} />
      <input type="search" value={query} onChange={(event) => onBrowseChange(kind, event.target.value)}
        placeholder={placeholders[kind]} aria-label="Поиск по стране" maxLength={100} />
      {query && <button type="button" className="icon-button" aria-label="Очистить поиск по стране"
        onClick={() => onBrowseChange(kind, "")}><X size={16} /></button>}
    </label>
    {kind !== "region" && <CountryRegionFilter countryId={country.id} value={regionId} onChange={setRegionId}
      showError={showError} />}
    <CountryPlaceList key={JSON.stringify([kind, selectedRegion, search])} browse={{ ...browse, query: search }}
      regionId={selectedRegion} visited={visited} marked={marked} count={selectedRegion ? visitedInRegion : counts[kind]} pending={pending}
      onPick={onPick} onMark={onMark} showError={showError} />
  </section>;
}
