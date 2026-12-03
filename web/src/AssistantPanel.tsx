import { ArrowDown, ArrowUp, ExternalLink, LoaderCircle, MapPin, MessageCircle, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, placeName, type Place } from "./api";
import { sendMessage, type ChatHistory, type OutgoingMessage, type Reply } from "./assistantApi";
import { FlightResultsPanel } from "./FlightsPanel";
import { StopPhoto } from "./StopPhoto";
import "./AssistantPanel.css";

interface Props {
  visible: boolean;
  selected: Place | null;
  showError: (error: unknown, display: (message: string) => void) => void;
  onPlace: (id: string) => void;
}

const russianDate = new Intl.DateTimeFormat("ru", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const dateLabel = (value: string) => russianDate.format(new Date(value + "T00:00:00Z"));

function ReplyText({ text, citations }: Pick<Reply, "text" | "citations">) {
  const characters = Array.from(text);
  const inline = citations.filter((source) => source.end !== null);
  const links = citations.filter((source) => source.end === null);
  const pieces: ReactNode[] = [];
  let previous = 0;
  inline.sort((left, right) => (left.end ?? 0) - (right.end ?? 0));
  inline.forEach((source, index) => {
    const end = source.end ?? previous;
    pieces.push(characters.slice(previous, end).join(""));
    pieces.push(<a key={index} className="assistant-citation" href={source.url}
      target="_blank" rel="noreferrer" aria-label={source.title} title={source.title}>[{index + 1}]</a>);
    previous = end;
  });
  pieces.push(characters.slice(previous).join(""));
  return <>
    {text && <p className="assistant-text">{pieces}</p>}
    {links.length > 0 && <ul className="assistant-sources" aria-label="Источники">
      {links.map(({ title, url }) => <li key={url}>
        <a href={url} target="_blank" rel="noreferrer">{title} <ExternalLink size={12} /></a>
      </li>)}
    </ul>}
  </>;
}

function Answer({ turnId, reply, onPlace }: { turnId: string; reply: Reply; onPlace: (id: string) => void }) {
  return <div className="assistant-answer">
    <ReplyText text={reply.text} citations={reply.citations} />
    {reply.flights.map((flight, index) => <section key={index} className="assistant-artifact">
      <h3>{flight.origin} → {flight.destination}</h3>
      <p className="assistant-meta">
        {dateLabel(flight.departure)}
        {flight.return_on ? " — " + dateLabel(flight.return_on) : ""}
        {" · " + flight.adults + " взр."}
      </p>
      <FlightResultsPanel result={flight.results} origin={flight.origin} />
    </section>)}
    {reply.itinerary && <section className="assistant-artifact">
      <h3>{reply.itinerary.title}</h3>
      <ol className="assistant-days">
        {reply.itinerary.days.map((day, dayIndex) => <li key={dayIndex}>
          <h4>День {dayIndex + 1} · {day.title}</h4>
          <ul>{day.stops.map((stop, stopIndex) => <li key={stopIndex}>
            <strong>{stop.name}</strong>
            <p>{stop.detail}</p>
            {(stop.photo_title || stop.place_id) && <StopPhoto turnId={turnId}
              dayIndex={dayIndex} stopIndex={stopIndex} name={stop.name} />}
            {stop.place_id && <button className="assistant-map-link" type="button" onClick={() => onPlace(stop.place_id!)}>
              <MapPin size={14} /> На карте
            </button>}
          </li>)}</ul>
        </li>)}
      </ol>
    </section>}
  </div>;
}

function UserMessage({ text, place }: { text: string; place: Place | null }) {
  return <div className="assistant-user">
    {place && <div className="assistant-meta"><MapPin size={13} /> {placeName(place)}</div>}
    <p className="assistant-text">{text}</p>
  </div>;
}

export function AssistantPanel({ visible, selected, showError, onPlace }: Props) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<ChatHistory | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [ignored, setIgnored] = useState<Place | null>(null);
  const [pending, setPending] = useState<{ text: string; place: Place | null } | null>(null);
  const [status, setStatus] = useState("");
  const [draftReply, setDraftReply] = useState("");
  const launcher = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<OutgoingMessage | null>(null);
  const loadVersion = useRef(0);
  const follow = useRef(true);
  const place = selected === ignored ? null : selected;

  useEffect(() => {
    if (!open || !visible || active.current) return;
    const controller = new AbortController();
    const version = ++loadVersion.current;
    setLoadError("");
    api<ChatHistory>("/assistant", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted && loadVersion.current === version) setHistory(result);
    }).catch((failure) => {
      if (!controller.signal.aborted && loadVersion.current === version) showError(failure, setLoadError);
    });
    return () => controller.abort();
  }, [open, visible, refresh, showError]);

  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    if (open && log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, visible, history, pending, status, draftReply]);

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
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [message, open, visible]);

  function close() {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }

  function showOnMap(id: string) {
    close();
    onPlace(id);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || active.current || !history?.enabled) return;
    const placeId = place?.id ?? null;
    const outgoing = attempt.current?.message === text && attempt.current.place_id === placeId
      ? attempt.current
      : { id: crypto.randomUUID(), message: text, place_id: placeId };
    attempt.current = outgoing;
    const controller = new AbortController();
    active.current = controller;
    ++loadVersion.current;
    follow.current = true;
    setError("");
    setLoadError("");
    setMessage("");
    setDraftReply("");
    setStatus("Готовлю ответ…");
    setPending({ text, place });
    try {
      const turn = await sendMessage(outgoing, controller.signal, (update) => {
        if (update.type === "status") {
          setDraftReply("");
          setStatus(update.text);
        } else {
          setDraftReply((current) => current + update.text);
          setStatus("");
        }
      });
      if (controller.signal.aborted) return;
      setHistory((current) => {
        const turns = current?.turns ?? [];
        return { enabled: true, turns: turns.some(({ id }) => id === turn.id) ? turns : [...turns, turn] };
      });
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

  if (!visible) return null;

  if (!open) return <button type="button" className="assistant-launch" aria-label="Trip Supporter" ref={launcher} onClick={() => {
    follow.current = true;
    setOpen(true);
  }}>
    <MessageCircle size={18} aria-hidden="true" /><span>Trip Supporter</span>
  </button>;

  return <section className="assistant-panel" aria-label="Trip Supporter" onKeyDown={(event) => {
    if (event.key === "Escape") close();
  }}>
    <header className="assistant-header">
      <h2>Trip Supporter</h2>
      <button className="icon-button" aria-label="Свернуть Trip Supporter" type="button" onClick={close}>
        <ArrowDown size={18} />
      </button>
    </header>
    <div className="assistant-log" role="log" aria-label="Сообщения" ref={log} onScroll={(event) => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
      follow.current = scrollHeight - scrollTop - clientHeight < 72;
    }}>
      {!history && !loadError && <p className="assistant-meta" role="status">Открываю чат…</p>}
      {loadError && <div>
        <p className="assistant-error" role="alert">{loadError}</p>
        <button type="button" className="light-button" onClick={() => setRefresh((current) => current + 1)}>Повторить</button>
      </div>}
      {history && !history.enabled && <p className="assistant-info" role="status">
        Для работы чата нужно подключить модель.
      </p>}
      {history?.enabled && !history.turns.length && !pending && <p className="assistant-info">
        Расскажи, куда хочешь поехать и что тебе интересно. Можно начать с места на карте.
      </p>}
      {history?.turns.map((turn) => <article key={turn.id} className="assistant-turn">
        <UserMessage text={turn.message} place={turn.place} />
        <Answer turnId={turn.id} reply={turn.reply} onPlace={showOnMap} />
      </article>)}
      {pending && <div className="assistant-turn">
        <UserMessage text={pending.text} place={pending.place} />
        {status && <p className="assistant-progress" role="status"><LoaderCircle size={15} className="spin" />{status}</p>}
        {draftReply && <p className="assistant-text" aria-live="off">{draftReply}</p>}
      </div>}
    </div>
    <form className="assistant-composer" onSubmit={submit}>
      {place && <div className="assistant-context">
        <MapPin size={15} aria-hidden="true" /><span>{placeName(place)}</span>
        <button type="button" aria-label="Убрать место из контекста" onClick={() => setIgnored(place)}><X size={14} /></button>
      </div>}
      {error && <p role="alert" className="assistant-error">{error}</p>}
      <div className="assistant-input-row">
        <textarea rows={1} ref={input} value={message} maxLength={3000} placeholder="Спланируй поездку…"
          aria-label="Сообщение для Trip Supporter" disabled={!history?.enabled || Boolean(pending)}
          onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button className="assistant-send" aria-label="Отправить" type="submit"
          disabled={!history?.enabled || !message.trim() || Boolean(pending)}>
          <ArrowUp size={21} />
        </button>
      </div>
    </form>
  </section>;
}
