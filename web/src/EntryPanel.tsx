import { ArrowLeft, ArrowUpRight, ChevronRight, Plane, Search, X } from "lucide-react";
import { placeName, type Place } from "./api";
import { entryStyles, travelCentre, type EntryGuide } from "./entry";

interface Props {
  passport: string;
  onPassport: (passport: string) => void;
  guide: EntryGuide | null;
  guideError: string;
  onRetry: () => void;
  selected: Place | null;
  onChoose: (place: Place) => void;
  onBack: () => void;
  onFlights: () => void;
  query: string;
  onQuery: (query: string) => void;
  results: Place[];
  searching: boolean;
  searchError: string;
}

const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "long", timeZone: "UTC" });
const comparePlaces = (first: Place, second: Place) => placeName(first).localeCompare(placeName(second), "ru");

function entryCountryId(place: Place) {
  return place.kind === "country" ? place.id : place.country_id ?? "";
}

export function EntryPanel({
  passport, onPassport, guide, guideError, onRetry, selected, onChoose, onBack, onFlights,
  query, onQuery, results, searching, searchError,
}: Props) {
  const link = guide?.travel_centre ?? travelCentre;
  const rules = new Map(guide?.rules.map((rule) => [rule.country_id, rule]));
  const rule = selected ? rules.get(entryCountryId(selected)) : undefined;
  const hasQuery = Boolean(query.trim());
  const list = hasQuery ? results : (guide?.rules.map(({ country }) => country).sort(comparePlaces) ?? []);
  const loadingGuide = !guide && !guideError;

  return <>
    <div className="panel-head entry-head">
      <h1>Условия въезда</h1>
      <p className="entry-scope">Туристическая поездка</p>
      <label className="passport-select">Загранпаспорт
        <select value={passport} onChange={(event) => onPassport(event.target.value)}>
          <option value="RU">Обычный паспорт РФ</option>
          <option value="other">Другой паспорт</option>
        </select>
      </label>
    </div>
    {guideError && <div className="guide-error" role="alert">
      <p>{guideError}</p><button className="light-button" onClick={onRetry}>Повторить</button>
    </div>}
    {selected ? <section key={selected.id} className="detail entry-detail" aria-label="Правила для направления">
      <button className="light-button back" onClick={onBack}><ArrowLeft size={16} /> К направлениям</button>
      <h2>{placeName(selected)}</h2>
      {selected.kind === "city" && rule && <p className="entry-scope">Правила для страны въезда · {placeName(rule.country)}</p>}
      {loadingGuide ? <p className="empty" role="status">Загружаю справочник…</p> : rule ? <>
        <div className="entry-status">
          <span className="swatch" style={{ backgroundColor: entryStyles[rule.mode].color }} />
          <strong>{entryStyles[rule.mode].label}</strong>
        </div>
        {rule.stay && <p className="entry-stay">{rule.stay}</p>}
        <p className="entry-summary">{rule.summary}</p>
        {guide?.checked_on && <p className="entry-date">
          Проверено <time dateTime={guide.checked_on}>{dateFormat.format(new Date(guide.checked_on))}</time>
        </p>}
        <ul className="entry-sources" aria-label="Официальные источники">
          {rule.sources.map(({ label, url }) => <li key={url}>
            <a href={url} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={15} /></a>
          </li>)}
        </ul>
      </> : <>
        <div className="entry-status"><span className="swatch" style={{ backgroundColor: entryStyles.unknown.color }} />
          <strong>{entryStyles.unknown.label}</strong>
        </div>
        <p className="entry-summary">Для выбранного паспорта и направления сверь условия в IATA Travel Centre.</p>
      </>}
      <a className="travel-link" href={link} target="_blank" rel="noreferrer">Проверить маршрут в IATA<ArrowUpRight size={15} /></a>
      <button className="secondary place-flights" type="button" onClick={onFlights}><Plane size={17} /> Авиабилеты</button>
    </section> : <div className="browse entry-browse">
      <label className="search-box">
        <Search size={18} />
        <input value={query} onChange={(event) => onQuery(event.target.value)}
          placeholder="Страна, территория или город" aria-label="Поиск направления" maxLength={100} />
        {query && <button type="button" className="icon-button" aria-label="Очистить поиск"
          onClick={() => onQuery("")}><X size={16} /></button>}
      </label>
      <h2 className="list-title">
        {hasQuery ? "Результаты" : "Проверенные направления"}
        {!hasQuery && !!guide?.rules.length && <span>{guide.rules.length}</span>}
      </h2>
      {searchError && hasQuery && <p className="empty" role="alert">{searchError}</p>}
      {(searching && hasQuery) || (loadingGuide && !hasQuery) ? (
        <p className="empty" role="status">{hasQuery ? "Ищу направления…" : "Загружаю справочник…"}</p>
      ) : list.length ? (
        <ul className="place-list entry-list">
          {list.map((place) => {
            const rule = rules.get(entryCountryId(place));
            const status = entryStyles[rule?.mode ?? "unknown"];
            const location = place.kind === "city" ? (rule ? placeName(rule.country) : "Город") + " · " : "";
            return <li key={place.id}><button type="button" onClick={() => onChoose(place)}>
              <span className="swatch" style={{ backgroundColor: status.color }} />
              <span className="place-text"><strong>{placeName(place)}</strong><small>{location}{status.label}</small></span>
              <ChevronRight size={16} />
            </button></li>;
          })}
        </ul>
      ) : !(hasQuery ? searchError : guideError) && <p className="empty">
        {hasQuery ? "Подходящих направлений нет." : passport === "RU"
          ? "Правила сейчас требуют повторной проверки." : "Для этого паспорта правила можно проверить в IATA."}
      </p>}
      <a className="travel-link" href={link} target="_blank" rel="noreferrer">Проверить маршрут в IATA<ArrowUpRight size={15} /></a>
    </div>}
  </>;
}
