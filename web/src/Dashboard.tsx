import {
  ArrowLeft, CalendarDays, Check, ChevronRight,
  CircleUserRound, Flag, Pencil, Plane,
  Plus, Search, ShieldCheck, Trash2, X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminPanel } from "./AdminPanel";
import { AtlasMap } from "./AtlasMap";
import { AtlasHeader, Notice, type AtlasView } from "./AtlasChrome";
import { AssistantPanel } from "./AssistantPanel";
import { api, emptyJournal, placeCountryName, placeName, RequestError, visitPeriodLabel, type Journal, type Kind, type Place, type VisitDetails } from "./api";
import { CountryPanel, type CountryBrowse } from "./CountryPanel";
import { EntryPanel } from "./EntryPanel";
import type { EntryGuide, PassportCountry } from "./entry";
import { FlightsPanel, type FlightAirport } from "./FlightsPanel";
import { scrollBehavior, useContentEntrance } from "./motion";
import { kinds, PlaceIcon } from "./PlaceIcon";
import { ProfilePanel } from "./ProfilePanel";
import { TripsPanel } from "./TripsPanel";
import { savedRouteKey, type Trip } from "./trip";
import type { TripItem, Workspace } from "./workspace";
import { visitDraft, VisitEditor, type DraftVisit } from "./VisitEditor";

const allKinds = Object.keys(kinds) as Kind[];

function placeSubtitle(place: Place) {
  return [kinds[place.kind].singular, placeCountryName(place), place.code].filter(Boolean).join(" · ");
}

export default function Dashboard({ username, canManageAccounts, onExpired }: {
  username: string;
  canManageAccounts: boolean;
  onExpired: () => void;
}) {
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
  const [assistantTripId, setAssistantTripId] = useState<string | null>(null);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [tripsError, setTripsError] = useState("");
  const [tripsRefresh, setTripsRefresh] = useState(0);
  const [tripMapTarget, setTripMapTarget] = useState<string | null>(null);
  const [requestedTrip, setRequestedTrip] = useState<{ id: string; place?: Place } | null>(null);
  const [replacement, setReplacement] = useState<{ tripId: string; item: TripItem; revision: number; prompt: string } | null>(null);
  const [decisionVersion, setDecisionVersion] = useState(0);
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
    if (view === "journal" || view === "trips" || view === "profile" || view === "admin"
      || (isEntry && !search)) return;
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
    if (tripMapTarget && (place.kind === "city" || place.kind === "airport")) {
      switchView("trips");
      setRequestedTrip({ id: tripMapTarget, place });
      return;
    }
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

  async function saveVisit(details: VisitDetails) {
    if (!draft || !selected || pending) return;
    const { id, isNew } = draft;
    const path = isNew
      ? "/journal/places/" + encodeURIComponent(selected.id) + "/visits"
      : "/journal/visits/" + id;
    const saved = await mutate(path, {
      method: isNew ? "POST" : "PATCH",
      body: JSON.stringify({ ...details, ...(isNew ? { id } : {}) }),
    });
    if (saved) setDraft((current) => current === draft ? null : current);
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
    if (next === "admin" && !canManageAccounts) return;
    setView(next);
    setKind("all");
    setNotice("");
    setTripMapTarget(null);
    setRequestedTrip(null);
    setReplacement(null);
    setAssistantTripId(null);
    resetSelection();
    if (next !== view) {
      if (next === "entry") {
        setPassportOverride("");
        setGuide(null);
        setGuideError("");
      }
      setAssistantOpen(false);
      sidePanel.current?.scrollTo(0, 0);
      if (window.matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: scrollBehavior() });
    }
  }

  function showPlaceOnMap(id: string) {
    if (view !== "places") switchView("places");
    void pick(id, false);
    if (window.matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }

  function openTripMap(id: string) {
    switchView("places");
    setTripMapTarget(id);
  }

  function askReplacement(tripId: string, item: TripItem, revision: number) {
    const date = item.start_at?.slice(0, 10) ?? item.day;
    const route = [item.origin, item.destination || item.title].filter(Boolean).join(" → ");
    const prompt = `Сравни варианты замены участка «${route}»${date ? " на " + date : ""}. Только в одну сторону. Покажи карточки вариантов маршрута.`;
    setReplacement({ tripId, item, revision, prompt });
    setAssistantTripId(tripId);
    setAssistantOpen(true);
  }

  function openTripSupport(id: string) {
    setReplacement(null);
    setAssistantTripId(id);
    setAssistantOpen(true);
  }

  function leaveTripSupport() {
    setReplacement(null);
    setAssistantTripId(null);
    setAssistantOpen(false);
  }

  async function addTripPlan(turnId: string, option: number) {
    if (!assistantTripId) return;
    const endpoint = `/trips/${assistantTripId}/workspace`;
    const current = await api<Workspace>(endpoint);
    await api<Workspace>(endpoint, { method: "PATCH", body: JSON.stringify({
      action: "add_plan", turn_id: turnId, option, revision: current.revision,
    }) });
    setDecisionVersion((value) => value + 1);
  }

  async function applyReplacement(turnId: string, option: number) {
    if (!replacement) return;
    const { tripId, item, revision } = replacement;
    try {
      await api(`/trips/${tripId}/workspace`, { method: "PATCH", body: JSON.stringify({
        action: "replace", item_id: item.id, revision, turn_id: turnId, option,
      }) });
    } catch (failure) {
      if (failure instanceof RequestError && failure.status === 409) {
        setDecisionVersion((value) => value + 1);
      }
      throw failure;
    }
    setReplacement(null);
    setDecisionVersion((value) => value + 1);
    setAssistantOpen(false);
    setNotice("Участок обновлён. Проверь стыковки и бронь.");
  }

  const entry = journal.entries.find(({ place }) => place.id === selected?.id);
  const visited = new Set(journal.visited_ids);
  const list = view === "journal"
    ? journal.entries.filter(({ place }) => kind === "all" || place.kind === kind).map(({ place }) => place)
    : places;
  const savedRoutes = new Set((trips ?? []).flatMap(({ assistant_turn_id: id, route_option: option, role }) =>
    id && (!role || role === "owner") ? [savedRouteKey(id, option)] : []));
  const assistantLauncher = view === "places";
  const assistantTrip = view === "trips" ? trips?.find(({ id }) => id === assistantTripId) : undefined;
  const countryOpen = !showFlights && selected?.kind === "country" && (view === "places" || view === "journal");
  const parentCountryId = selected?.country_id;
  const backLabel = view === "journal" ? "Журнал" : "К поиску";
  const visits = selected && <>
    <div className="visits-heading"><h3>Визиты</h3>
      <button className="light-button" disabled={pending}
        onClick={() => setDraft(visitDraft())}>
        <Plus size={16} /> Добавить
      </button>
    </div>
    {draft && <VisitEditor draft={draft} pending={pending}
      onChange={setDraft} onSave={saveVisit} onCancel={() => setDraft(null)} />}
    {!!entry?.visits.length ? (
      <ul className="visit-list">
        {entry.visits.map((visit) => {
          const dates = visitPeriodLabel(visit);
          return <li key={visit.id}>
            <CalendarDays size={16} />
            <span className="visit-summary">{dates}{visit.note && <small>{visit.note}</small>}</span>
            <button className="icon-button" aria-label={"Изменить визит " + dates}
              disabled={pending} onClick={() => setDraft(visitDraft(visit))}><Pencil size={15} /></button>
            <button className="icon-button delete" aria-label={"Удалить визит " + dates}
              disabled={pending} onClick={async () => {
                const removed = await mutate("/journal/visits/" + visit.id, { method: "DELETE" });
                if (removed && draft?.id === visit.id) setDraft(null);
              }}><Trash2 size={15} /></button>
          </li>;
        })}
      </ul>
    ) : !draft && <p className="empty">Для этого места ещё нет записей о визитах.</p>}
  </>;

  return (
    <main className="dashboard">
      <AtlasHeader view={view} onChange={switchView}>
        {canManageAccounts && <button type="button" className="profile-button"
          aria-label="Панель управления" aria-pressed={view === "admin"} title="Панель управления"
          onClick={() => switchView("admin")}><ShieldCheck size={20} aria-hidden="true" /></button>}
        <button type="button" className="profile-button" aria-label="Профиль" aria-pressed={view === "profile"}
          onClick={() => switchView("profile")}><CircleUserRound size={20} /><span className="owner">{username}</span></button>
      </AtlasHeader>

      {view === "admin" && canManageAccounts ? <AdminPanel username={username} showError={showError} /> :
      <div className={`workspace${view === "profile" ? " show-profile" : view === "trips" ? " show-trips" : assistantLauncher ? " has-assistant" : ""}${countryOpen ? " country-open" : ""}`}>
        <aside ref={sidePanel} className="side-panel" aria-label={view === "entry" ? "Условия въезда" : view === "trips" ? "Поездки" : view === "profile" ? "Личный кабинет" : "Места и визиты"}>
          <div className="panel-content" ref={panelContent}>
          {tripMapTarget && <div className="panel-notice">
            <Notice>Выбери город или аэропорт на карте, чтобы добавить его в поездку.</Notice>
            <button className="light-button" type="button" onClick={() => {
              const id = tripMapTarget; switchView("trips"); setRequestedTrip({ id });
            }}>Вернуться в поездку</button>
          </div>}
          {view === "trips" && notice && <div className="panel-notice"><Notice>{notice}</Notice></div>}
          {view === "profile" ? <ProfilePanel username={username}
            signingOut={pending} notice={notice}
            onSignOut={signOut} onOpenJournal={() => switchView("journal")} onOpenTrips={() => switchView("trips")}
            showError={showError} passportCountries={passportCountries} passportError={passportError}
            onRetryPassports={() => setPassportRetry((value) => value + 1)} />
          : view === "trips" ? <TripsPanel trips={trips} username={username} requestedTrip={requestedTrip} decisionVersion={decisionVersion}
            onPickMap={openTripMap} onAskAssistant={askReplacement} onOpenSupport={openTripSupport} onLeaveTrip={leaveTripSupport}
            loadError={tripsError} onTripChange={tripChanged} showError={showError}
            onPlace={showPlaceOnMap} onPlan={() => { setAssistantTripId(null); setAssistantOpen(true); }}
            onRetry={() => setTripsRefresh((value) => value + 1)} />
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
            {view === "journal" && <h1>Журнал</h1>}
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
          flightSelection={showFlights} entryMode={view === "entry"} entryRules={guide?.rules} />
      </div>}
      <AssistantPanel key={assistantTrip?.id ?? "general"} trip={assistantTrip}
        visible={assistantLauncher || view === "trips"} showLauncher={assistantLauncher}
        open={assistantOpen} onOpenChange={setAssistantOpen} username={username}
        selected={selected} showError={showError} onPlace={showPlaceOnMap} savedRoutes={savedRoutes} onTripChange={tripChanged}
        replacement={replacement} onApplyReplacement={applyReplacement}
        onAddTripPlan={assistantTrip && assistantTrip.role !== "viewer" ? addTripPlan : undefined} />
    </main>
  );
}
