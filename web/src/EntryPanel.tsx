import { ArrowLeft, ArrowUpRight, ChevronRight, Plane, Search, X } from "lucide-react";
import { placeCountryName, placeName, type Place } from "./api";
import { entryColor, entryStyles, travelCentre, type DestinationRule, type EntryGuide, type PassportCountry } from "./entry";
import { passportOptions } from "./passportOptions";
import { SelectField } from "./SelectField";

interface Props {
  passport: string;
  profilePassport?: boolean;
  onPassport: (passport: string) => void;
  passportCountries: PassportCountry[] | null;
  passportError?: string;
  onRetryPassports?: () => void;
  guide: EntryGuide | null;
  guideError: string;
  onRetry: () => void;
  selected: Place | null;
  onChoose: (place: Place) => void;
  onBack: () => void;
  onFlights?: () => void;
  query: string;
  onQuery: (query: string) => void;
  results: Place[];
  searching: boolean;
  searchError?: string;
}

const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "long", timeZone: "UTC" });
const comparePlaces = (first: Place, second: Place) => placeName(first).localeCompare(placeName(second), "ru");

function ruleFor(place: Place, rules: Map<string, DestinationRule>) {
  return rules.get(place.id) ?? rules.get(place.region_id ?? "") ?? rules.get(place.country_id ?? "");
}

export function EntryPanel({
  passport, profilePassport = true, onPassport, passportCountries, passportError, onRetryPassports,
  guide, guideError, onRetry, selected, onChoose, onBack, onFlights,
  query, onQuery, results, searching, searchError,
}: Props) {
  const link = guide?.travel_centre ?? travelCentre;
  const rules = new Map(guide?.rules.map((rule) => [rule.country_id, rule]));
  const rule = selected ? ruleFor(selected, rules) : undefined;
  const countryName = selected && placeCountryName(selected);
  const hasQuery = Boolean(query.trim());
  const list = hasQuery ? results : (guide?.rules.map(({ country }) => country).sort(comparePlaces) ?? []);
  const loadingGuide = !guide && !guideError;

  return <>
    <div className="panel-head entry-head">
      <h1>Условия въезда</h1>
      <p className="entry-scope">Туристическая поездка</p>
      <SelectField label="Страна паспорта" value={passport} searchable disabled={!passportCountries}
        options={passportOptions(passportCountries, passport, profilePassport ? "Из профиля" : undefined)} onChange={onPassport} />
      {passportError && <div>
        <p className="entry-scope" role="alert">{passportError}</p>
        {onRetryPassports && <button type="button" className="light-button" onClick={onRetryPassports}>Загрузить страны</button>}
      </div>}
    </div>
    {guideError && <div className="guide-error" role="alert">
      <p>{guideError}</p><button className="light-button" onClick={onRetry}>Повторить</button>
    </div>}
    {selected ? <section key={selected.id} className="detail entry-detail" aria-label="Правила для направления">
      <button className="light-button back" onClick={onBack}><ArrowLeft size={16} /> К направлениям</button>
      <h2>{placeName(selected)}</h2>
      {countryName && rule?.country_id !== selected.country_id && <p className="entry-scope">{countryName}</p>}
      {selected.id !== rule?.country_id && rule && <p className="entry-scope">Правила для направления · {placeName(rule.country)}</p>}
      {loadingGuide ? <p className="empty" role="status">Загружаю справочник…</p> : rule ? <>
        <div className="entry-status">
          <span className="swatch" style={{ backgroundColor: entryColor(rule) }} />
          <strong>{entryStyles[rule.mode].label}</strong>
          {!rule.verified && <span className="entry-reference">Справочно</span>}
        </div>
        {rule.stay && <p className="entry-stay">{rule.stay}</p>}
        {rule.summary && <p className="entry-summary">{rule.summary}</p>}
        <p className="entry-date">
          {rule.verified ? "Проверено" : "Данные от"} <time dateTime={rule.source_date}>{dateFormat.format(new Date(rule.source_date))}</time>
          {!rule.verified && " · сверь перед поездкой"}
        </p>
        {rule.sources.length > 0 && <ul className="entry-sources" aria-label="Источники условий въезда">
          {rule.sources.map(({ label, url }) => <li key={url}>
            <a href={url} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={15} /></a>
          </li>)}
        </ul>}
      </> : <>
        <div className="entry-status"><span className="swatch" style={{ backgroundColor: entryStyles.unknown.color }} />
          <strong>{entryStyles.unknown.label}</strong>
        </div>
        <p className="entry-summary">Для выбранного паспорта и направления сверь условия в IATA Travel Centre.</p>
      </>}
      <a className="travel-link" href={link} target="_blank" rel="noreferrer">Проверить маршрут в IATA<ArrowUpRight size={15} /></a>
      {onFlights && selected.kind !== "region" && <button className="secondary place-flights" type="button" onClick={onFlights}><Plane size={17} /> Авиабилеты</button>}
    </section> : <div className="browse entry-browse">
      <label className="search-box">
        <Search size={18} />
        <input value={query} onChange={(event) => onQuery(event.target.value)}
          placeholder="Страна, территория или город" aria-label="Поиск направления" maxLength={100} />
        {query && <button type="button" className="icon-button" aria-label="Очистить поиск"
          onClick={() => onQuery("")}><X size={16} /></button>}
      </label>
      <h2 className="list-title">
        {hasQuery ? "Результаты" : "Направления"}
        {!hasQuery && !!guide?.rules.length && <span>{guide.rules.length}</span>}
      </h2>
      {!hasQuery && guide?.reference_on && <p className="entry-scope">
        Справочные данные от <time dateTime={guide.reference_on}>{dateFormat.format(new Date(guide.reference_on))}</time>
      </p>}
      {searchError && hasQuery && <p className="empty" role="alert">{searchError}</p>}
      {(searching && hasQuery) || (loadingGuide && !hasQuery) ? (
        <p className="empty" role="status">{hasQuery ? "Ищу направления…" : "Загружаю справочник…"}</p>
      ) : list.length ? (
        <ul className="place-list entry-list">
          {list.map((place) => {
            const rule = ruleFor(place, rules);
            const status = entryStyles[rule?.mode ?? "unknown"];
            const location = placeCountryName(place) ?? (place.kind === "city" ? "Город" : null);
            return <li key={place.id}><button type="button" onClick={() => onChoose(place)}>
              <span className="swatch" style={{ backgroundColor: rule ? entryColor(rule) : status.color }} />
              <span className="place-text"><strong>{placeName(place)}</strong>
                <small>{location && location + " · "}{status.label}{rule && !rule.verified && " · справочно"}</small></span>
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
