import {
  ArrowLeft, ArrowUpRight, CalendarDays, Check, ChevronRight, CircleAlert,
  CircleUserRound, Compass, Flag, LoaderCircle, Pencil, Plane,
  Plus, Search, Trash2, X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AtlasMap } from "./AtlasMap";
import { AtlasTabs, type AtlasView } from "./AtlasTabs";
import { AssistantPanel } from "./AssistantPanel";
import { api, emptyJournal, placeCountryName, placeName, RequestError, type Journal, type Kind, type Place, type Visit } from "./api";
import { CountryPanel, type CountryBrowse } from "./CountryPanel";
import { EntryPanel } from "./EntryPanel";
import type { DestinationRule, EntryGuide, PassportCountry } from "./entry";
import { FlightsPanel, type FlightAirport } from "./FlightsPanel";
import { scrollBehavior, useContentEntrance } from "./motion";
import { kinds, PlaceIcon } from "./PlaceIcon";
import { ProfilePanel } from "./ProfilePanel";
import { TripsPanel } from "./TripsPanel";
import type { Trip } from "./trip";

interface Owner {
  username: string;
}

const allKinds = Object.keys(kinds) as Kind[];
const noEntryRules: DestinationRule[] = [];

function placeSubtitle(place: Place) {
  return [kinds[place.kind].singular, placeCountryName(place), place.code].filter(Boolean).join(" · ");
}

function Brand() {
  return <div className="brand"><span className="brand-mark"><Compass size={22} /></span><span>Trip Jinx</span></div>;
}

function Notice({ children }: { children: string }) {
  return <div className="notice" role="alert"><CircleAlert size={16} /><span>{children}</span></div>;
}

function Login({ onLogin }: { onLogin: (owner: Owner) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      onLogin(await api<Owner>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: body.get("username"), password: body.get("password") }),
      }));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="login-layout">
      <div className="login-card">
        <Brand />
        <h1>Личный атлас</h1>
        <form onSubmit={submit}>
          <label>Логин<input name="username" autoComplete="username" required maxLength={80} /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
          {error && <Notice>{error}</Notice>}
          <button className="primary" type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="spin" size={18} /> : <ArrowUpRight size={18} />} Войти
          </button>
        </form>
      </div>
    </main>
  );
}

function dateText(date: string | null) {
  if (!date) return "Без даты";
  if (date.length === 4) return date;
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric", month: "long", timeZone: "UTC",
    ...(date.length === 10 ? { day: "numeric" } : {}),
  };
  return new Intl.DateTimeFormat("ru", options).format(new Date(date.length === 7 ? date + "-01" : date));
}

interface DraftVisit { id: string; date: string; isNew: boolean }

function Dashboard({ owner, onExpired }: { owner: Owner; onExpired: () => void }) {
  const [journal, setJournal] = useState(emptyJournal);
  const [view, setView] = useState<AtlasView>("places");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [entryQuery, setEntryQuery] = useState("");
  const [passportOverride, setPassportOverride] = useState("");
  const [passportCountries, setPassportCountries] = useState<PassportCountry[] | null>(null);
  const [passportError, setPassportError] = useState("");
  const [passportRetry, setPassportRetry] = useState(0);
  const [guide, setGuide] = useState<EntryGuide | null>(null);
  const [guideError, setGuideError] = useState("");
  const [guideRetry, setGuideRetry] = useState(0);
  const [places, setPlaces] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [countryBrowse, setCountryBrowse] = useState<CountryBrowse | null>(null);
  const [showFlights, setShowFlights] = useState(false);
  const [flightOrigin, setFlightOrigin] = useState<FlightAirport | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [searchError, setSearchError] = useState("");
  const [draft, setDraft] = useState<DraftVisit | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [tripsError, setTripsError] = useState("");
  const [tripsRefresh, setTripsRefresh] = useState(0);
  const loadVersion = useRef(0);
  const pickVersion = useRef(0);
  const sidePanel = useRef<HTMLElement>(null);
  const panelContent = useContentEntrance<HTMLDivElement>(view);
  const panelScroll = useRef(0);
  const needsPassports = view === "profile" || view === "entry";

  useEffect(() => () => cancelAnimationFrame(panelScroll.current), []);

  const showError = useCallback((error: unknown, display: (message: string) => void) => {
    if (error instanceof RequestError && error.status === 401) onExpired();
    else display((error as Error).message);
  }, [onExpired]);

  const reload = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const next = await api<Journal>("/journal");
      if (version === loadVersion.current) setJournal(next);
    } catch (error) {
      if (version === loadVersion.current) showError(error, setNotice);
    }
  }, [showError]);

  useEffect(() => {
    void reload();
    const sync = () => { if (!document.hidden) void reload(); };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const timer = window.setInterval(sync, 25000);
    return () => {
      ++loadVersion.current;
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      window.clearInterval(timer);
    };
  }, [reload]);

  useEffect(() => {
    const isEntry = view === "entry";
    const search = isEntry ? entryQuery.trim() : query;
    if (view === "journal" || view === "trips" || view === "profile" || (isEntry && !search)) return;
    const controller = new AbortController();
    setSearchError("");
    setPlaces([]);
    setLoading(true);
    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: search, limit: "24" });
      if (isEntry) {
        params.append("kind", "country");
        params.append("kind", "city");
        params.append("kind", "region");
      } else if (kind !== "all") params.set("kind", kind);
      try {
        const found = await api<Place[]>("/places?" + params.toString(), { signal: controller.signal });
        if (!controller.signal.aborted) setPlaces(found);
      } catch (error) {
        if (!controller.signal.aborted) showError(error, setSearchError);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, search ? 160 : 0);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [kind, query, entryQuery, view, showError]);

  useEffect(() => {
    if (!needsPassports || passportCountries) return;
    const controller = new AbortController();
    setPassportError("");
    api<PassportCountry[]>("/entry/passports", { signal: controller.signal }).then((countries) => {
      if (!controller.signal.aborted) setPassportCountries(countries.sort((a, b) => a.name.localeCompare(b.name, "ru")));
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setPassportError);
    });
    return () => controller.abort();
  }, [needsPassports, passportCountries, passportRetry, showError]);

  useEffect(() => {
    if (view !== "entry") return;
    const controller = new AbortController();
    setGuide(null);
    setGuideError("");
    const params = new URLSearchParams({ include_reference: "true" });
    if (passportOverride) params.set("passport", passportOverride);
    api<EntryGuide>("/entry?" + params.toString(), { signal: controller.signal })
      .then((next) => { if (!controller.signal.aborted) setGuide(next); })
      .catch((error) => { if (!controller.signal.aborted) showError(error, setGuideError); });
    return () => controller.abort();
  }, [passportOverride, view, guideRetry, showError]);

  useEffect(() => {
    if (view !== "trips" && !assistantOpen) return;
    const controller = new AbortController();
    setTripsError("");
    api<Trip[]>("/trips", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setTrips(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setTripsError);
    });
    return () => controller.abort();
  }, [assistantOpen, showError, tripsRefresh, view]);

  function tripChanged(trip: Trip) {
    setTrips((current) => current?.some(({ id }) => id === trip.id)
      ? current.map((item) => item.id === trip.id ? trip : item)
      : [trip, ...(current ?? [])]);
    setTripsRefresh((value) => value + 1);
  }

  function showPanelOnMobile() {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    cancelAnimationFrame(panelScroll.current);
    panelScroll.current = requestAnimationFrame(() => {
      sidePanel.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    });
  }

  function choose(place: Place, scrollToDetails = true) {
    ++pickVersion.current;
    setSelected(place);
    setCountryBrowse((current) => {
      if (place.kind === "country") {
        return current?.country.id === place.id ? current : { country: place, kind: "city", query: "" };
      }
      return current?.country.id === place.country_id ? current : null;
    });
    setDraft(null);
    setNotice("");
    if (place.kind === "region") setShowFlights(false);
    sidePanel.current?.scrollTo(0, 0);
    if (scrollToDetails) showPanelOnMobile();
  }

  function resetSelection() {
    ++pickVersion.current;
    cancelAnimationFrame(panelScroll.current);
    setSelected(null);
    setCountryBrowse(null);
    setDraft(null);
    setShowFlights(false);
  }

  function returnToBrowse() {
    resetSelection();
    setNotice("");
    sidePanel.current?.scrollTo(0, 0);
    showPanelOnMobile();
  }

  function openFlights() {
    setShowFlights(true);
    sidePanel.current?.scrollTo(0, 0);
    showPanelOnMobile();
  }

  async function pick(id: string, scrollToDetails = true) {
    const version = ++pickVersion.current;
    try {
      const place = await api<Place>("/places/" + encodeURIComponent(id));
      if (version === pickVersion.current) choose(place, scrollToDetails);
    } catch (error) {
      if (version === pickVersion.current) showError(error, setNotice);
    }
  }

  async function mutate(path: string, options: RequestInit) {
    setPending(true);
    setNotice("");
    try {
      await api(path, options);
      await reload();
      return true;
    } catch (error) {
      showError(error, setNotice);
      return false;
    } finally {
      setPending(false);
    }
  }

  function toggleMark(id: string, marked: boolean) {
    void mutate("/journal/marks/" + encodeURIComponent(id), { method: marked ? "DELETE" : "PUT" });
  }

  async function saveVisit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !selected) return;
    const { id, date, isNew } = draft;
    const path = isNew
      ? "/journal/places/" + encodeURIComponent(selected.id) + "/visits"
      : "/journal/visits/" + id;
    const saved = await mutate(path, {
      method: isNew ? "POST" : "PATCH",
      body: JSON.stringify({ ...(isNew ? { id } : {}), date: date.trim() || null }),
    });
    if (saved) setDraft(null);
  }

  async function signOut() {
    setPending(true);
    try {
      await api("/auth/logout", { method: "POST" });
      onExpired();
    } catch (error) {
      showError(error, setNotice);
    } finally {
      setPending(false);
    }
  }

  function switchView(next: AtlasView) {
    setView(next);
    setKind("all");
    setNotice("");
    resetSelection();
    if (next !== view) {
      if (next === "entry") {
        setPassportOverride("");
        setGuide(null);
        setGuideError("");
      }
      setAssistantOpen(false);
      sidePanel.current?.scrollTo(0, 0);
      if (window.matchMedia("(max-width: 760px)").matches) window.scrollTo(0, 0);
    }
  }

  function showPlaceOnMap(id: string) {
    if (view !== "places") switchView("places");
    void pick(id, false);
    if (window.matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }

  function edit(visit: Visit) {
    setDraft({ id: visit.id, date: visit.date ?? "", isNew: false });
  }

  const entry = journal.entries.find(({ place }) => place.id === selected?.id);
  const visited = new Set(journal.visited_ids);
  const list = view === "journal"
    ? journal.entries.filter(({ place }) => kind === "all" || place.kind === kind).map(({ place }) => place)
    : places;
  const savedTurns = new Set((trips ?? []).flatMap(({ assistant_turn_id: id }) => id ? [id] : []));
  const assistantLauncher = view === "places";
  const countryOpen = !showFlights && selected?.kind === "country" && (view === "places" || view === "journal");
  const parentCountryId = selected?.country_id;
  const backLabel = view === "journal" ? "Журнал" : "К поиску";
  const visits = selected && <>
    <div className="visits-heading"><h3>Визиты</h3>
      <button className="light-button" disabled={pending}
        onClick={() => setDraft({ id: crypto.randomUUID(), date: "", isNew: true })}>
        <Plus size={16} /> Добавить
      </button>
    </div>
    {draft && <form className="visit-form" onSubmit={saveVisit}>
      <label>Дата визита
        <input autoFocus value={draft.date} placeholder="ГГГГ, ГГГГ-ММ или ГГГГ-ММ-ДД" maxLength={10}
          onChange={(event) => setDraft({ ...draft, date: event.target.value })} />
      </label>
      <div className="visit-form-actions">
        <button className="secondary" disabled={pending} type="submit">Сохранить</button>
        <button className="icon-button" aria-label="Отменить" disabled={pending} type="button"
          onClick={() => setDraft(null)}><X size={18} /></button>
      </div>
    </form>}
    {!!entry?.visits.length ? (
      <ul className="visit-list">
        {entry.visits.map((visit) => (
          <li key={visit.id}>
            <CalendarDays size={16} /><span>{dateText(visit.date)}</span>
            <button className="icon-button" aria-label={"Изменить визит " + dateText(visit.date)}
              disabled={pending} onClick={() => edit(visit)}><Pencil size={15} /></button>
            <button className="icon-button delete" aria-label={"Удалить визит " + dateText(visit.date)}
              disabled={pending} onClick={async () => {
                const removed = await mutate("/journal/visits/" + visit.id, { method: "DELETE" });
                if (removed && draft?.id === visit.id) setDraft(null);
              }}><Trash2 size={15} /></button>
          </li>
        ))}
      </ul>
    ) : !draft && <p className="empty">Для этого места ещё нет записей о визитах.</p>}
  </>;

  return (
    <main className="dashboard">
      <header className="topbar">
        <Brand />
        <AtlasTabs view={view} onChange={switchView} />
        <div className="account">
          <button type="button" className="profile-button" aria-label="Профиль" aria-pressed={view === "profile"}
            onClick={() => switchView("profile")}><CircleUserRound size={20} /><span className="owner">{owner.username}</span></button>
        </div>
      </header>

      <div className={`workspace${view === "profile" ? " show-profile" : view === "trips" ? " show-trips" : assistantLauncher ? " has-assistant" : ""}${countryOpen ? " country-open" : ""}`}>
        <aside ref={sidePanel} className="side-panel" aria-label={view === "entry" ? "Условия въезда" : view === "trips" ? "Поездки" : view === "profile" ? "Профиль" : "Места и визиты"}>
          <div className="panel-content" ref={panelContent}>
          {view === "profile" ? <ProfilePanel username={owner.username} signingOut={pending} notice={notice}
            onSignOut={signOut} showError={showError} passportCountries={passportCountries} passportError={passportError}
            onRetryPassports={() => setPassportRetry((value) => value + 1)} />
          : view === "trips" ? <TripsPanel trips={trips} loadError={tripsError} onTripChange={tripChanged} showError={showError}
            onPlace={showPlaceOnMap} onPlan={() => setAssistantOpen(true)} onRetry={() => setTripsRefresh((value) => value + 1)} />
          : showFlights && selected ? (
            <FlightsPanel destination={selected} origin={flightOrigin} onOrigin={setFlightOrigin}
              onBack={() => { setShowFlights(false); showPanelOnMobile(); }} showError={showError} />
          ) : view === "entry" ? <>
            {notice && <div className="panel-notice"><Notice>{notice}</Notice></div>}
            <EntryPanel passport={passportOverride || guide?.passport || ""} onPassport={(value) => {
              if (value !== passportOverride) { setGuide(null); setGuideError(""); setPassportOverride(value); }
            }} passportCountries={passportCountries} passportError={passportError}
              onRetryPassports={() => setPassportRetry((value) => value + 1)}
              guide={guide} guideError={guideError} onRetry={() => setGuideRetry((version) => version + 1)}
              selected={selected} onChoose={choose} onBack={resetSelection} onFlights={openFlights}
              query={entryQuery} onQuery={setEntryQuery}
              results={places} searching={loading} searchError={searchError} />
          </> : <>
          {!countryOpen && <div className="panel-head">
            <h1>{view === "journal" ? "Журнал" : "Мой атлас"}</h1>
            <div className="stats" aria-label="Посещённые места">
              {allKinds.map((category) => (
                <button className="stat" key={category}
                  aria-pressed={view === "journal" && kind === category}
                  onClick={() => { setView("journal"); setKind(category); resetSelection(); }}>
                  <strong key={journal.counts[category]} className="stat-count">{journal.counts[category]}</strong><span>{kinds[category].label}</span>
                </button>
              ))}
            </div>
          </div>}

          {notice && <div className="panel-notice"><Notice>{notice}</Notice></div>}
          {countryOpen && countryBrowse ? (
            <CountryPanel key={countryBrowse.country.id} browse={countryBrowse} journal={journal} pending={pending}
              onBrowseChange={(kind, query) => setCountryBrowse({ ...countryBrowse, kind, query })}
              onBack={returnToBrowse} backLabel={backLabel} onFlights={openFlights} onPick={choose}
              onMark={toggleMark} showError={showError} visits={visits} />
          ) : selected ? (
            <div className="detail" key={selected.id}>
              <div className="detail-navigation">
                <button className="light-button" onClick={countryBrowse ? () => choose(countryBrowse.country) : returnToBrowse}>
                  <ArrowLeft size={16} />{countryBrowse ? placeName(countryBrowse.country) : backLabel}
                </button>
                {!countryBrowse && parentCountryId && <button className="light-button" onClick={() => void pick(parentCountryId)}>
                  <Flag size={16} /> Открыть страну
                </button>}
              </div>
              <div className="detail-title">
                <PlaceIcon place={selected} />
                <div><p>{placeSubtitle(selected)}</p>
                  <h2>{placeName(selected)}</h2></div>
              </div>
              <button className={entry?.marked ? "secondary marked" : "primary"}
                disabled={pending} aria-pressed={Boolean(entry?.marked)}
                onClick={() => toggleMark(selected.id, Boolean(entry?.marked))}>
                {entry?.marked ? <Check size={18} /> : <Plus size={18} />}
                {entry?.marked ? "Снять отметку" : visited.has(selected.id) ? "Отметить отдельно" : "Отметить посещение"}
              </button>
              {selected.kind !== "region" && <button className="secondary place-flights" type="button"
                onClick={openFlights}><Plane size={17} /> Авиабилеты</button>}
              {visits}
            </div>
          ) : (
            <div className="browse">
              {view === "places" && (
                <label className="search-box">
                  <Search size={18} />
                  <input value={query} onChange={(event) => setQuery(event.target.value)}
                    placeholder="Место или код аэропорта" aria-label="Поиск мест" maxLength={100} />
                  {query && <button type="button" className="icon-button" aria-label="Очистить поиск"
                    onClick={() => setQuery("")}><X size={16} /></button>}
                </label>
              )}
              <div className="kinds" role="group" aria-label="Тип места">
                <button aria-pressed={kind === "all"} onClick={() => setKind("all")}>Все</button>
                {allKinds.map((category) => <button key={category} aria-pressed={kind === category}
                  onClick={() => setKind(category)}>{kinds[category].label}</button>)}
              </div>
              <h2 className="list-title">{view === "journal" ? "Посещённые места" : query ? "Результаты" : "Места"}</h2>
              {searchError && view === "places" && <Notice>{searchError}</Notice>}
              {loading && view === "places" ? <p className="empty" role="status">Ищу места…</p>
                : list.length ? (
                  <ul className="place-list" key={kind}>
                    {list.map((place) => (
                      <li key={place.id}>
                        <button type="button" onClick={() => choose(place)}>
                          <PlaceIcon place={place} />
                          <span className="place-text"><strong>{placeName(place)}</strong>
                            <small>{placeSubtitle(place)}</small></span>
                          {visited.has(place.id) ? <Check className="visited-tick" size={17} /> : <ChevronRight size={16} />}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : !searchError && <p className="empty">{view === "journal" ? "Отметки этого типа появятся здесь." : "Подходящих мест нет."}</p>}
            </div>
          )}
          </>}
          </div>
        </aside>
        <AtlasMap journal={journal} selected={selected} onPick={view === "trips" ? showPlaceOnMap : pick}
          flightSelection={showFlights} entryRules={view === "entry" ? guide?.rules ?? noEntryRules : undefined} />
      </div>
      <AssistantPanel visible={assistantLauncher || view === "trips"} showLauncher={assistantLauncher}
        open={assistantOpen} onOpenChange={setAssistantOpen} username={owner.username}
        selected={selected} showError={showError} onPlace={showPlaceOnMap} savedTurns={savedTurns} onTripChange={tripChanged} />
    </main>
  );
}

export function App() {
  const [owner, setOwner] = useState<Owner | null | undefined>(undefined);
  const [error, setError] = useState("");
  const expired = useCallback(() => setOwner(null), []);
  useEffect(() => {
    const controller = new AbortController();
    api<Owner>("/auth/session", { signal: controller.signal }).then(setOwner).catch((error) => {
      if (controller.signal.aborted) return;
      if (error instanceof RequestError && error.status === 401) setOwner(null);
      else setError((error as Error).message);
    });
    return () => controller.abort();
  }, []);
  if (error) return <main className="boot"><Brand /><Notice>{error}</Notice>
    <button className="secondary" onClick={() => window.location.reload()}>Повторить</button></main>;
  if (owner === undefined) return <main className="boot"><Brand /><LoaderCircle className="spin" aria-label="Открываю журнал" /></main>;
  if (owner === null) return <Login onLogin={setOwner} />;
  return <Dashboard owner={owner} onExpired={expired} />;
}
