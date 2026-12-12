import { ArrowDown, ArrowUp, Check, ExternalLink, LoaderCircle, Luggage, MapPin, MessageCircle, PanelLeft, Plus, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, placeCountryName, placeName, type Place } from "./api";
import { chatHistoryPath, sendMessage, type ChatHistory, type Conversation, type OutgoingMessage, type Reply, type ReplyMetrics } from "./assistantApi";
import { FlightResultsPanel } from "./FlightsPanel";
import { ItineraryDays } from "./ItineraryDays";
import { RouteDetails } from "./RouteDetails";
import { AssistantMarkdown, externalUrl } from "./AssistantMarkdown";
import { AssistantMetrics } from "./AssistantMetrics";
import { prefersReducedMotion } from "./motion";
import { savedRouteKey, type Trip } from "./trip";
import "./AssistantPanel.css";

interface Props {
  visible: boolean;
  showLauncher: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  username: string;
  trip?: Pick<Trip, "id" | "title">;
  selected: Place | null;
  showError: (error: unknown, display: (message: string) => void) => void;
  onPlace: (id: string) => void;
  savedRoutes: ReadonlySet<string>;
  onTripChange: (trip: Trip) => void;
  replacement: { prompt: string } | null;
  onApplyReplacement: (turnId: string, option: number) => Promise<void>;
  onAddTripPlan?: (turnId: string, option: number) => Promise<void>;
}

const russianDate = new Intl.DateTimeFormat("ru", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const dateLabel = (value: string) => russianDate.format(new Date(value + "T00:00:00Z"));
const compactAssistant = "(max-width: 760px)";
const maxContextPlaces = 10;

function storedChat(key: string) {
  try { return window.localStorage.getItem(key) || null; }
  catch { return null; }
}

function ReplyText({ text, citations }: Pick<Reply, "text" | "citations">) {
  const links = new Map<string, string>();
  for (const source of citations) {
    const url = externalUrl(source.url);
    if (url && !links.has(url)) links.set(url, source.title);
  }
  return <>
    {text && <AssistantMarkdown text={text} />}
    {links.size > 0 && <ul className="assistant-sources" aria-label="Источники">
      {[...links].map(([url, title]) => <li key={url}>
        <a href={url} target="_blank" rel="noopener noreferrer">{title} <ExternalLink size={12} /></a>
      </li>)}
    </ul>}
  </>;
}

function SaveTrip({ turnId, option = 0, title, saved, showError, onTripChange, onAddTripPlan }: {
  turnId: string;
  option?: number;
  title?: string;
  saved: boolean;
  showError: Props["showError"];
  onTripChange: Props["onTripChange"];
  onAddTripPlan?: Props["onAddTripPlan"];
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);
  const done = onAddTripPlan ? added : saved;
  const action = onAddTripPlan ? "Добавить в эту поездку" : "Сохранить в поездки";
  async function save() {
    setSaving(true);
    setError("");
    try {
      if (onAddTripPlan) {
        await onAddTripPlan(turnId, option);
        setAdded(true);
      } else {
        const path = `/trips/from-assistant/${turnId}${option ? `?option=${option}` : ""}`;
        onTripChange(await api<Trip>(path, { method: "PUT" }));
      }
    } catch (failure) {
      showError(failure, setError);
    } finally {
      setSaving(false);
    }
  }
  return <div className="assistant-save">
    {done ? <span className="assistant-meta" role="status"><Check size={15} /> {onAddTripPlan ? "Добавлено в маршрут" : "Сохранено в поездках"}</span> :
      <button className="light-button" type="button" onClick={save} disabled={saving}
        aria-label={title ? `${action} — ${title}` : undefined}>
        {saving ? <LoaderCircle size={16} className="spin" /> : <Luggage size={16} />} {action}
      </button>}
    {error && <p className="assistant-error" role="alert">{error}</p>}
  </div>;
}

function Answer({ turnId, reply, onPlace, savedRoutes, showError, onTripChange, onApplyReplacement, onAddTripPlan }: {
  turnId: string;
  reply: Reply;
  onPlace: Props["onPlace"];
  savedRoutes: Props["savedRoutes"];
  showError: Props["showError"];
  onTripChange: Props["onTripChange"];
  onApplyReplacement?: Props["onApplyReplacement"];
  onAddTripPlan?: Props["onAddTripPlan"];
}) {
  const [applying, setApplying] = useState<number | null>(null);
  const [applyError, setApplyError] = useState("");
  const options = reply.route_options ?? [];
  const flightCards = reply.flights.map((flight, index) => <section key={index} className="assistant-artifact">
      <h3>{flight.origin} → {flight.destination}</h3>
      <p className="assistant-meta">
        {dateLabel(flight.departure)}
        {flight.return_on ? " — " + dateLabel(flight.return_on) : ""}
        {" · " + flight.adults + " взр."}
      </p>
      <FlightResultsPanel result={flight.results} origin={flight.origin} comparison={flight.comparison} />
  </section>);
  async function apply(option: number) {
    setApplying(option);
    setApplyError("");
    try { await onApplyReplacement?.(turnId, option); }
    catch (failure) { showError(failure, setApplyError); }
    finally { setApplying(null); }
  }
  return <div className="assistant-answer">
    {reply.metrics && <AssistantMetrics metrics={reply.metrics} />}
    <ReplyText text={reply.text} citations={reply.citations} />
    {options.length > 0 && <section className="assistant-artifact">
      <h3>Сравнение маршрутов</h3>
      <div className="route-options">
        {options.map((option, index) => <article key={index} className="route-option">
          <h4>{option.title}</h4>
          <RouteDetails option={option} />
          {onApplyReplacement && option.directions.length === 1 ? <div className="assistant-save">
            <button type="button" className="light-button" disabled={applying !== null}
              onClick={() => void apply(index + 1)}>
              {applying === index + 1 ? "Обновляю поездку…" : "Заменить участок"}
            </button>
          </div> : <SaveTrip turnId={turnId} option={index + 1} title={option.title}
            saved={savedRoutes.has(savedRouteKey(turnId, index + 1))}
            showError={showError} onTripChange={onTripChange} onAddTripPlan={onAddTripPlan} />}
        </article>)}
      </div>
      {applyError && <p className="assistant-error" role="alert">{applyError}</p>}
    </section>}
    {options.length > 0 && flightCards.length > 0 ? <details className="assistant-artifact route-flight-cards">
      <summary>Предложения перелётов</summary>
      {flightCards}
    </details> : flightCards}
    {reply.itinerary && <section className="assistant-artifact">
      <h3>{reply.itinerary.title}</h3>
      <ItineraryDays itinerary={reply.itinerary} turnId={turnId} onPlace={onPlace} />
      <SaveTrip turnId={turnId} saved={savedRoutes.has(savedRouteKey(turnId))}
        showError={showError} onTripChange={onTripChange} onAddTripPlan={onAddTripPlan} />
    </section>}
  </div>;
}

function UserMessage({ text, places }: { text: string; places: Place[] }) {
  return <div className="assistant-user">
    {places.length > 0 && <div className="assistant-meta assistant-message-places">
      <MapPin size={13} aria-hidden="true" /><span>{places.map(placeName).join(" · ")}</span>
    </div>}
    <p className="assistant-text">{text}</p>
  </div>;
}

function ContextCitySearch({ places, onAdd, onClose, showError }: {
  places: Place[];
  onAdd: (place: Place) => void;
  onClose: () => void;
  showError: Props["showError"];
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [error, setError] = useState("");
  const term = query.trim();

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: term, kind: "city", limit: "8" });
      try {
        const found = await api<Place[]>("/places?" + params, { signal: controller.signal });
        if (!controller.signal.aborted) setResults(found);
      } catch (failure) {
        if (!controller.signal.aborted) showError(failure, setError);
      }
    }, 160);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [term, showError]);

  return <div className="assistant-city-search" onKeyDown={(event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }}>
    <label className="search-box">
      <Search size={16} aria-hidden="true" />
      <input type="search" autoFocus aria-label="Поиск города для контекста" placeholder="Название города"
        value={query} maxLength={100} onChange={(event) => {
          if (event.target.value.trim() !== term) {
            setResults(null);
            setError("");
          }
          setQuery(event.target.value);
        }} onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }} />
    </label>
    {error && <p className="assistant-error" role="alert">{error}</p>}
    {term && !error && !results && <p className="assistant-meta" role="status">Ищу города…</p>}
    {results?.length === 0 && <p className="assistant-meta" role="status">Города не найдены.</p>}
    {results && results.length > 0 && <ul aria-label="Найденные города">
      {results.map((place) => {
        const added = places.some(({ id }) => id === place.id);
        return <li key={place.id}>
          <button type="button" className="light-button" disabled={added} onClick={() => onAdd(place)}>
            {added ? <Check size={15} /> : <Plus size={15} />}
            <span>{[placeName(place), placeCountryName(place)].filter(Boolean).join(" · ")}</span>
          </button>
        </li>;
      })}
    </ul>}
  </div>;
}

export function AssistantPanel({
  visible, showLauncher, open, onOpenChange, username, trip, selected, showError, onPlace, savedRoutes,
  onTripChange, replacement, onApplyReplacement, onAddTripPlan,
}: Props) {
  const storageKey = `trip-jinx:chat:${username}`;
  const tripId = trip?.id;
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [chatId, setChatId] = useState<string | null>(() => tripId ? null : storedChat(storageKey));
  const [chatError, setChatError] = useState("");
  const [chatRefresh, setChatRefresh] = useState(0);
  const [creating, setCreating] = useState(false);
  const [history, setHistory] = useState<ChatHistory | null>(null);
  const [loadError, setLoadError] = useState("");
  const [olderError, setOlderError] = useState("");
  const [olderLoading, setOlderLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [replacementAnswer, setReplacementAnswer] = useState<{ id: string; request: NonNullable<Props["replacement"]> } | null>(null);
  const [contexts, setContexts] = useState(new Map<string | null, Place[]>());
  const [contextSearchOpen, setContextSearchOpen] = useState(false);
  const [pending, setPending] = useState<{ text: string; places: Place[]; startedAt: number } | null>(null);
  const [metrics, setMetrics] = useState<ReplyMetrics | null>(null);
  const [status, setStatus] = useState("");
  const [draftReply, setDraftReply] = useState("");
  const [present, setPresent] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia(compactAssistant).matches);
  const [historyOpen, setHistoryOpen] = useState(!compact && !tripId);
  const launcher = useRef<HTMLButtonElement>(null);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const contextToggle = useRef<HTMLButtonElement>(null);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<OutgoingMessage | null>(null);
  const loadVersion = useRef(0);
  const chatVersion = useRef(0);
  const pagination = useRef<AbortController | null>(null);
  const anchor = useRef<{ top: number; height: number } | null>(null);
  const drafts = useRef(new Map<string | null, string>());
  const follow = useRef(true);
  const places = contexts.get(chatId) ?? (selected ? [selected] : []);
  const canCompose = Boolean(history?.enabled) && !pending && !creating;
  const contextFull = places.length >= maxContextPlaces;
  const knownChat = chats?.some(({ id }) => id === chatId) ?? false;
  const expanded = open && visible;

  useEffect(() => {
    if (!replacement) return;
    setMessage((current) => current.trim() ? current.trim() + "\n\n" + replacement.prompt : replacement.prompt);
    setReplacementAnswer(null);
  }, [replacement]);

  function updateContext(next: Place[]) {
    setContexts((current) => new Map(current).set(chatId, next));
  }

  function closeContextSearch() {
    setContextSearchOpen(false);
    contextToggle.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (expanded) setPresent(true);
    else if (prefersReducedMotion()) setPresent(false);
  }, [expanded]);

  useEffect(() => {
    const media = window.matchMedia(compactAssistant);
    function resize() {
      setCompact(media.matches);
      setHistoryOpen(!media.matches && !tripId);
    }
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, [tripId]);

  useLayoutEffect(() => {
    if (expanded && compact && historyOpen) sidebar.current?.focus({ preventScroll: true });
  }, [expanded, compact, historyOpen]);

  useEffect(() => {
    if (!open || !visible) return;
    const controller = new AbortController();
    const version = ++chatVersion.current;
    const current = () => !controller.signal.aborted && chatVersion.current === version;
    setChatError("");
    const request = tripId
      ? api<Conversation>(`/assistant/conversations/trip/${tripId}`, {
        method: "PUT", signal: controller.signal,
      }).then((chat) => [chat])
      : api<Conversation[]>("/assistant/conversations", { signal: controller.signal });
    request.then((result) => {
      if (!current()) return;
      setChats(result);
      setChatId((id) => result.some((chat) => chat.id === id) ? id : tripId ? result[0]?.id ?? null : null);
    }).catch((failure) => {
      if (current()) showError(failure, setChatError);
    });
    return () => controller.abort();
  }, [open, visible, chatRefresh, showError, tripId]);

  useEffect(() => {
    if (!open || !visible || !knownChat || active.current) return;
    const controller = new AbortController();
    const version = ++loadVersion.current;
    setLoadError("");
    api<ChatHistory>(chatHistoryPath(chatId), { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted && loadVersion.current === version) setHistory(result);
    }).catch((failure) => {
      if (!controller.signal.aborted && loadVersion.current === version) showError(failure, setLoadError);
    });
    return () => controller.abort();
  }, [open, visible, knownChat, chatId, refresh, showError]);

  useEffect(() => () => {
    active.current?.abort();
    pagination.current?.abort();
  }, []);

  useEffect(() => {
    if (!knownChat || tripId) return;
    try { window.localStorage.setItem(storageKey, chatId ?? ""); }
    catch { /* The active chat is still available in this tab. */ }
  }, [knownChat, chatId, storageKey, tripId]);

  useEffect(() => {
    if (open && log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, visible, history, pending, status, draftReply, metrics]);

  useLayoutEffect(() => {
    if (anchor.current && log.current) {
      log.current.scrollTop = anchor.current.top + log.current.scrollHeight - anchor.current.height;
    }
    anchor.current = null;
  }, [history]);

  useLayoutEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    const resize = () => {
      const scrollTop = textarea.scrollTop;
      textarea.style.height = "auto";
      const border = textarea.offsetHeight - textarea.clientHeight;
      textarea.style.height = (textarea.scrollHeight + border) + "px";
      textarea.scrollTop = scrollTop;
      if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
    };
    resize();
    const row = textarea.parentElement;
    let width = row?.clientWidth;
    const observer = new ResizeObserver(() => {
      if (row?.clientWidth === width) return;
      width = row?.clientWidth;
      resize();
    });
    if (row) observer.observe(row);
    return () => observer.disconnect();
  }, [message, open, visible]);

  function close() {
    pagination.current?.abort();
    pagination.current = null;
    setOlderLoading(false);
    if (compact) setHistoryOpen(false);
    onOpenChange(false);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }

  function showOnMap(id: string) {
    close();
    onPlace(id);
  }

  function chooseChat(id: string | null) {
    if (id === chatId || active.current) return;
    ++loadVersion.current;
    pagination.current?.abort();
    pagination.current = null;
    setOlderLoading(false);
    setOlderError("");
    drafts.current.set(chatId, message);
    setMessage(drafts.current.get(id) ?? "");
    setContextSearchOpen(false);
    setHistory(null);
    setLoadError("");
    setError("");
    setChatId(id);
    follow.current = true;
  }

  function hideHistory() {
    setHistoryOpen(false);
    historyToggle.current?.focus({ preventScroll: true });
  }

  function openChat(id: string | null) {
    chooseChat(id);
    if (compact) hideHistory();
  }

  async function createChat() {
    if (!chats || creating || active.current) return;
    ++chatVersion.current;
    setChatError("");
    setCreating(true);
    try {
      const chat = await api<Conversation>("/assistant/conversations", { method: "POST" });
      setChats((current) => [chat, ...(current ?? [])]);
      openChat(chat.id);
    } catch (failure) {
      showError(failure, setChatError);
    } finally {
      setCreating(false);
    }
  }

  async function loadOlder() {
    const before = history?.turns[0]?.id;
    if (!before || pagination.current) return;
    const controller = new AbortController();
    pagination.current = controller;
    setOlderError("");
    setOlderLoading(true);
    try {
      const next = await api<ChatHistory>(chatHistoryPath(chatId, before), { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (log.current) anchor.current = { top: log.current.scrollTop, height: log.current.scrollHeight };
      follow.current = false;
      setHistory((current) => current?.turns[0]?.id === before
        ? { ...current, has_older: next.has_older, turns: [...next.turns, ...current.turns] }
        : current);
    } catch (failure) {
      if (!controller.signal.aborted) showError(failure, setOlderError);
    } finally {
      if (pagination.current === controller) {
        pagination.current = null;
        setOlderLoading(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || active.current || creating || !history?.enabled) return;
    const placeIds = places.map(({ id }) => id);
    const previous = attempt.current;
    const outgoing = previous?.message === text && previous.conversation_id === chatId
      && previous.place_ids.length === placeIds.length && previous.place_ids.every((id, index) => id === placeIds[index])
      ? previous
      : { id: crypto.randomUUID(), message: text, place_ids: placeIds, conversation_id: chatId };
    attempt.current = outgoing;
    if (replacement) setReplacementAnswer({ id: outgoing.id, request: replacement });
    const controller = new AbortController();
    active.current = controller;
    ++loadVersion.current;
    follow.current = true;
    setError("");
    setLoadError("");
    setMessage("");
    setContextSearchOpen(false);
    setDraftReply("");
    setMetrics(null);
    setStatus("Готовлю ответ…");
    setPending({ text, places, startedAt: performance.now() });
    try {
      const turn = await sendMessage(outgoing, controller.signal, (update) => {
        if (update.type === "status") {
          setDraftReply("");
          setStatus(update.text);
        } else if (update.type === "metrics") {
          setMetrics(update.metrics);
        } else {
          setDraftReply((current) => current + update.text);
          setStatus("");
        }
      });
      if (controller.signal.aborted) return;
      setHistory((current) => {
        const turns = current?.turns ?? [];
        return { enabled: true, has_older: current?.has_older ?? false, turns: turns.some(({ id }) => id === turn.id) ? turns : [...turns, turn] };
      });
      if (chatId) setChatRefresh((value) => value + 1);
      attempt.current = null;
    } catch (failure) {
      if (!controller.signal.aborted) {
        setMessage(text);
        showError(failure, setError);
        setRefresh((current) => current + 1);
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) {
        setPending(null);
        setDraftReply("");
        setStatus("");
        if (window.matchMedia("(min-width: 761px)").matches) requestAnimationFrame(() => input.current?.focus());
      }
    }
  }

  if (!visible && !present) return null;

  const chatFailure = chatError && <div>
    <p className="assistant-error" role="alert">{chatError}</p>
    {!chats && <button type="button" className="light-button" onClick={() => setChatRefresh((value) => value + 1)}>Повторить</button>}
  </div>;

  return <>
  {!expanded && showLauncher && <button type="button" className="assistant-launch" aria-label="Trip Supporter" ref={launcher} onClick={() => {
    follow.current = true;
    onOpenChange(true);
  }}>
    <MessageCircle size={18} aria-hidden="true" /><span>Trip Supporter</span>
  </button>}

  {(expanded || present) && <section className={expanded ? "assistant-panel" : "assistant-panel assistant-panel-closing"}
    aria-label="Trip Supporter" data-history-open={historyOpen} data-trip={Boolean(trip)} inert={!expanded} onAnimationEnd={(event) => {
      if (!expanded && event.target === event.currentTarget) setPresent(false);
    }} onKeyDown={(event) => {
    if (event.key === "Escape") {
      if (compact && historyOpen) hideHistory();
      else close();
    }
  }}>
    <header className="assistant-header">
      {!trip && <button className="icon-button assistant-history-toggle" type="button" ref={historyToggle}
        aria-label={historyOpen ? "Скрыть историю чатов" : "Показать историю чатов"}
        aria-controls="assistant-history" aria-expanded={historyOpen}
        onClick={() => historyOpen ? hideHistory() : setHistoryOpen(true)}><PanelLeft size={18} /></button>}
      <div className="assistant-heading">
        <h2>Trip Supporter</h2>
        {trip && <p className="assistant-meta">{trip.title}</p>}
      </div>
      <button className="icon-button" aria-label="Свернуть Trip Supporter" type="button" onClick={close}>
        <ArrowDown size={18} />
      </button>
    </header>
    <div className="assistant-body">
      {!trip && <nav className="assistant-history" id="assistant-history" aria-label="Сохранённые чаты"
        ref={sidebar} tabIndex={-1} inert={!historyOpen}>
        <button className="secondary assistant-new-chat" type="button" onClick={createChat} disabled={!chats || Boolean(pending) || creating}>
          {creating ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />} Новый чат
        </button>
        <div className="assistant-history-scroll">
          {historyOpen && chatFailure}
          {!chats && !chatError && <p className="assistant-meta" role="status">Загружаю чаты…</p>}
          {chats && <ul>
            {chats.map(({ id, title }) => <li key={id ?? "main"}>
              <button type="button" className="assistant-history-item" aria-current={id === chatId ? "true" : undefined}
                disabled={Boolean(pending) || creating} title={title} onClick={() => openChat(id)}>
                <MessageCircle size={15} aria-hidden="true" /><span>{title}</span>
              </button>
            </li>)}
          </ul>}
        </div>
      </nav>}
      {!trip && compact && <button className="assistant-history-scrim" type="button" tabIndex={-1}
        aria-label="Закрыть историю чатов" inert={!historyOpen} onClick={hideHistory} />}
      <div className="assistant-thread" inert={compact && historyOpen}>
        <div className="assistant-log" role="log" aria-label="Сообщения" ref={log} onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          follow.current = scrollHeight - scrollTop - clientHeight < 72;
        }}>
          {!history && !loadError && !chatError && <p className="assistant-meta" role="status">Открываю чат…</p>}
          {!historyOpen && chatFailure}
          {loadError && <div>
            <p className="assistant-error" role="alert">{loadError}</p>
            <button type="button" className="light-button" onClick={() => setRefresh((current) => current + 1)}>Повторить</button>
          </div>}
          {history && !history.enabled && <p className="assistant-info" role="status">
            Для работы чата нужно подключить модель.
          </p>}
          {history?.enabled && !history.turns.length && !pending && <div>
            <p className="assistant-info">{trip ? "Спроси про расписание, пересадки или план этой поездки."
              : "Расскажи, куда хочешь поехать и что тебе интересно."}</p>
            {!message.trim() && <button className="light-button" type="button" onClick={() => {
              setMessage(trip ? "Проверь стыковки и скажи, что нужно уточнить перед поездкой." : "Сравни способы добраться из ");
              input.current?.focus();
            }}>{trip ? "Проверить стыковки" : "Сравнить способы добраться"}</button>}
          </div>}
          {history?.has_older && <div className="assistant-older">
            <button type="button" className="light-button" onClick={loadOlder} disabled={olderLoading || Boolean(pending)}>
              {olderLoading ? "Загружаю…" : "Загрузить предыдущие сообщения"}
            </button>
            {olderError && <p className="assistant-error" role="alert">{olderError}</p>}
          </div>}
          {history?.turns.map((turn) => <article key={turn.id} className="assistant-turn">
            <UserMessage text={turn.message} places={turn.places ?? (turn.place ? [turn.place] : [])} />
            <Answer turnId={turn.id} reply={turn.reply} onPlace={showOnMap} savedRoutes={savedRoutes}
              showError={showError} onTripChange={onTripChange}
              onAddTripPlan={onAddTripPlan}
              onApplyReplacement={replacementAnswer?.id === turn.id && replacementAnswer.request === replacement
                ? onApplyReplacement : undefined} />
          </article>)}
          {pending && <div className="assistant-turn">
            <UserMessage text={pending.text} places={pending.places} />
            <AssistantMetrics metrics={metrics} startedAt={pending.startedAt} status={status} />
            {draftReply && <div aria-live="off"><AssistantMarkdown text={draftReply} /></div>}
          </div>}
        </div>
        <form className="assistant-composer" onSubmit={submit}>
          <div className="assistant-context-list" role="group" aria-label="Места в контексте">
            {places.map((place) => <div key={place.id} className="assistant-context">
              <MapPin size={15} aria-hidden="true" /><span title={placeName(place)}>{placeName(place)}</span>
              <button type="button" aria-label={`Убрать из контекста: ${placeName(place)}`} disabled={!canCompose}
                onClick={() => updateContext(places.filter(({ id }) => id !== place.id))}><X size={14} /></button>
            </div>)}
            {contextFull ? <span className="assistant-meta">До {maxContextPlaces} мест</span> :
              <button type="button" className="light-button assistant-context-add" ref={contextToggle}
                aria-expanded={contextSearchOpen} disabled={!canCompose}
                onClick={() => setContextSearchOpen((value) => !value)}>
                <Plus size={16} /> Добавить город
              </button>}
          </div>
          {contextSearchOpen && canCompose && !contextFull && <ContextCitySearch places={places} showError={showError}
            onClose={closeContextSearch} onAdd={(place) => {
              updateContext([...places, place]);
              closeContextSearch();
            }} />}
          {error && <p role="alert" className="assistant-error">{error}</p>}
          <div className="assistant-input-row">
            <textarea rows={1} ref={input} value={message} maxLength={3000} placeholder="Спланируй поездку…"
              aria-label="Сообщение для Trip Supporter" disabled={!canCompose}
              onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button className="assistant-send" aria-label="Отправить" type="submit"
              disabled={!canCompose || !message.trim()}>
              <ArrowUp size={21} />
            </button>
          </div>
        </form>
      </div>
    </div>
  </section>}
  </>;
}
