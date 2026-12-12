import { useEffect, useState, type FormEvent } from "react";
import { api, placeCountryName, placeName, type Place } from "./api";
import { itemKinds, type ItemDraft } from "./workspace";

function deviceOffset() {
  const minutes = -new Date().getTimezoneOffset();
  const absolute = Math.abs(minutes);
  return (minutes < 0 ? "-" : "+") + String(Math.floor(absolute / 60)).padStart(2, "0")
    + ":" + String(absolute % 60).padStart(2, "0");
}

function clockValue(stamp: string | null | undefined) {
  const offset = stamp?.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1];
  return { local: stamp?.slice(0, 16) ?? "", offset: offset === "Z" ? "+00:00" : offset ?? deviceOffset() };
}

export function TripItemEditor({ item, startOn, pending, selectedPlace, onSave, onCancel, onPickMap }: {
  item?: ItemDraft;
  startOn: string | null;
  pending: boolean;
  selectedPlace?: Place;
  onSave: (item: ItemDraft) => void;
  onCancel: () => void;
  onPickMap: () => void;
}) {
  const [kind, setKind] = useState<ItemDraft["kind"]>(item?.kind ?? "stop");
  const [title, setTitle] = useState(selectedPlace ? placeName(selectedPlace) : item?.title ?? "");
  const [destination, setDestination] = useState(selectedPlace ? placeName(selectedPlace) : item?.destination ?? "");
  const [placeId, setPlaceId] = useState(selectedPlace?.id ?? item?.place_id ?? null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [placeError, setPlaceError] = useState("");
  const departure = clockValue(item?.start_at);
  const arrival = clockValue(item?.end_at);
  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) { setResults([]); setPlaceError(""); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Place[]>(`/places?kind=city&kind=airport&limit=6&q=${encodeURIComponent(search)}`, { signal: controller.signal })
        .then((places) => { if (!controller.signal.aborted) { setResults(places); setPlaceError(""); } })
        .catch(() => { if (!controller.signal.aborted) setPlaceError("Поиск мест сейчас недоступен."); });
    }, 170);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const stamp = (key: string) => value(key) ? value(key) + ":00" + value(key + "_offset") : null;
    onSave({
      kind, title, place_id: placeId, destination: kind === "stop" ? "" : destination,
      day: value("day") || null, start_at: stamp("start_at"), end_at: stamp("end_at"),
      origin: value("origin"), detail: value("detail"),
    });
  }

  return <form className="visit-form trip-form trip-item-editor" onSubmit={submit}>
    <label>Тип
      <select value={kind} onChange={(event) => setKind(event.target.value as ItemDraft["kind"])}>
        {Object.entries(itemKinds).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
    </label>
    <label>Название<input value={title} required maxLength={120} onChange={(event) => setTitle(event.target.value)} /></label>
    {kind !== "stop" && kind !== "stay" && <div className="trip-dates">
      <label>Откуда<input name="origin" maxLength={120} defaultValue={item?.origin} /></label>
      <label>Куда<input value={destination} maxLength={120} onChange={(event) => {
        setDestination(event.target.value); setPlaceId(null);
      }} /></label>
    </div>}
    <label>Место в Атласе<input value={query} onChange={(event) => setQuery(event.target.value)}
      placeholder={placeId ? "Место выбрано" : "Город или аэропорт"} maxLength={100} /></label>
    {placeError && <p className="empty" role="status">{placeError}</p>}
    {results.length > 0 && <ul className="place-list">
      {results.map((place) => <li key={place.id}><button type="button" onClick={() => {
        setTitle(placeName(place)); setDestination(placeName(place)); setPlaceId(place.id); setQuery(""); setResults([]);
      }}>{placeName(place)} {placeCountryName(place) ?? place.code ?? ""}</button></li>)}
    </ul>}
    {!item && <button className="light-button" type="button" onClick={onPickMap}>Выбрать город на карте</button>}
    <label>День<input type="date" name="day" defaultValue={item?.day ?? startOn ?? ""} /></label>
    <div className="trip-dates">
      <label>{kind === "stay" ? "Заезд" : "Начало"}<input name="start_at" type="datetime-local" defaultValue={departure.local} /></label>
      <label>Смещение от UTC<input name="start_at_offset" inputMode="text" defaultValue={departure.offset}
        required pattern="(?:[+]|-)(?:0[0-9]|1[0-4]):[0-5][0-9]" title="Например, +03:00" /></label>
      <label>{kind === "stay" ? "Выезд" : "Окончание"}<input name="end_at" type="datetime-local" defaultValue={arrival.local} /></label>
      <label>Смещение от UTC<input name="end_at_offset" inputMode="text" defaultValue={arrival.offset}
        required pattern="(?:[+]|-)(?:0[0-9]|1[0-4]):[0-5][0-9]" title="Например, +03:00" /></label>
    </div>
    <label>Заметка<textarea name="detail" rows={2} maxLength={460} defaultValue={item?.detail} /></label>
    <div className="trip-actions">
      <button className="primary" type="submit" disabled={pending}>Сохранить участок</button>
      <button className="light-button" type="button" disabled={pending} onClick={onCancel}>Отмена</button>
    </div>
  </form>;
}
