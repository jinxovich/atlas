import { useEffect, useState, type FormEvent } from "react";
import { api, apiResponse, RequestError, type Place } from "./api";
import { externalUrl } from "./AssistantMarkdown";
import { TripItemEditor } from "./TripItemEditor";
import type { Trip } from "./trip";
import {
  documentPath, itemDate, itemKinds, itemTime, offlineStore, uploadPdf,
  type Booking, type MemberRole, type PlanChange, type SharedItem, type TripDocument, type TripItem, type Workspace,
} from "./workspace";

type ShowError = (error: unknown, display: (message: string) => void) => void;
interface Member { username: string; role: MemberRole }

export function ItemSummary({ item }: { item: SharedItem }) {
  const date = itemDate(item);
  return <>
    <span className="field-label">{[itemKinds[item.kind], date].filter(Boolean).join(" · ")}</span>
    <h3>{item.title}</h3>
    {(item.origin || item.destination) && <p>{[item.origin, item.destination].filter(Boolean).join(" → ")}</p>}
    {(item.start_at || item.end_at) && <p>{[item.start_at, item.end_at].filter(Boolean).map((value) => itemTime(value!)).join(" → ")}</p>}
  </>;
}

function BookingFields({ item, onSave, pending }: {
  item: TripItem; onSave: (booking: Booking | null) => void; pending: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      provider: String(form.get("provider")).trim(), address: String(form.get("address")).trim(),
      reference: String(form.get("reference")).trim(), note: String(form.get("note")).trim(),
    });
  }
  return <form className="visit-form trip-form" onSubmit={submit}>
    <label>Перевозчик, отель или номер рейса<input name="provider" maxLength={120} defaultValue={item.booking?.provider} /></label>
    <label>Код брони<input name="reference" maxLength={120} defaultValue={item.booking?.reference} /></label>
    <label>Адрес<input name="address" maxLength={240} defaultValue={item.booking?.address} /></label>
    <label>Примечание к брони<textarea name="note" rows={2} maxLength={460} defaultValue={item.booking?.note} /></label>
    <div className="trip-actions">
      <button className="light-button" disabled={pending}>Сохранить бронь</button>
      {item.booking && <button className="light-button" type="button" disabled={pending} onClick={() => onSave(null)}>Очистить бронь</button>}
    </div>
  </form>;
}

function TicketDetails({ item, file, tripId }: { item: TripItem; file?: TripDocument; tripId: string }) {
  const booking = item.booking;
  return <>
    {booking?.provider && <p>{booking.provider}</p>}
    {booking?.address && <p><a className="travel-link" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(booking.address)}`}
      target="_blank" rel="noreferrer">{booking.address}</a></p>}
    {booking?.reference && <p>Код брони <strong>{booking.reference}</strong></p>}
    {booking?.note && <p>{booking.note}</p>}
    {file && <a className="travel-link" download href={"/api" + documentPath(tripId, file.id)}>{file.name}</a>}
  </>;
}

function TripSharing({ tripId, shared, showError }: { tripId: string; shared: boolean; showError: ShowError }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [link, setLink] = useState("");
  const [active, setActive] = useState(shared);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const endpoint = `/trips/${tripId}`;

  async function run(action: () => Promise<void>) {
    setPending(true); setError(""); setStatus("");
    try { await action(); } catch (failure) { showError(failure, setError); }
    finally { setPending(false); }
  }

  async function refresh() { setMembers(await api<Member[]>(endpoint + "/members")); }
  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void run(async () => {
      await api(endpoint + "/members", { method: "PUT", body: JSON.stringify(Object.fromEntries(fields)) });
      form.reset();
      await refresh();
    });
  }

  return <details className="trip-workspace-section" onToggle={(event) => {
    if (event.currentTarget.open && members === null && !pending) void run(refresh);
  }}>
    <summary>Поделиться поездкой</summary>
    <p className="empty">Ссылка открывает маршрут. Билеты, брони и заметки доступны приглашённым участникам.</p>
    <div className="trip-actions">
      <button className="light-button" type="button" disabled={pending} onClick={() => void run(async () => {
        const { token } = await api<{ token: string }>(endpoint + "/share", { method: "PUT" });
        setLink(`${location.origin}/#trip=${token}`); setActive(true);
      })}>{active ? "Заменить ссылку" : "Создать ссылку"}</button>
      {active && <button className="light-button" type="button" disabled={pending} onClick={() => void run(async () => {
        await api(endpoint + "/share", { method: "DELETE" }); setLink(""); setActive(false);
      })}>Отозвать ссылку</button>}
    </div>
    {link && <label className="trip-share-url">Ссылка для просмотра<input readOnly value={link} onFocus={(event) => event.target.select()} /></label>}
    {link && <button className="light-button" type="button" onClick={() => void run(async () => {
      await navigator.clipboard.writeText(link); setStatus("Ссылка скопирована.");
    })}>Скопировать ссылку</button>}
    <form className="visit-form trip-form" onSubmit={invite}>
      <label>Логин попутчика<input name="username" required maxLength={80} /></label>
      <label>Доступ<select name="role"><option value="viewer">Просмотр</option><option value="editor">Редактирование</option></select></label>
      <button className="light-button" disabled={pending}>Пригласить или обновить доступ</button>
    </form>
    {members?.length ? <ul className="trip-members">{members.map(({ username, role }) => <li key={username}>
      <span>{username} · {role === "editor" ? "редактирование" : "просмотр"}</span>
      <button className="light-button" type="button" disabled={pending} onClick={() => void run(async () => {
        await api(endpoint + "/members/" + encodeURIComponent(username), { method: "DELETE" }); await refresh();
      })}>Убрать доступ</button>
    </li>)}</ul> : null}
    {error && <p className="notice" role="alert">{error}</p>}
    {status && <p className="empty" role="status">{status}</p>}
  </details>;
}

function DownloadTrip({ trip, plan, username, showError }: {
  trip: Trip; plan: Workspace; username: string; showError: ShowError;
}) {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = new FormData(event.currentTarget).getAll("pdf");
    setPending(true); setStatus(""); setError("");
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (!registration?.active) throw new Error("Обнови страницу, чтобы включить офлайн-доступ.");
      const chosen = plan.documents.filter((file) => selected.includes(file.id));
      const files = [];
      for (const file of chosen) {
        const response = await apiResponse(documentPath(trip.id, file.id));
        files.push({ item_id: file.item_id, name: file.name, blob: await response.blob() });
      }
      const store = await offlineStore();
      await store.saveTrip(username, {
        id: trip.id, title: trip.title, saved_at: new Date().toISOString(), items: plan.items, files,
      });
      setStatus("Копия сохранена на этом устройстве.");
    } catch (failure) { showError(failure, setError); }
    finally { setPending(false); }
  }
  return <details className="trip-workspace-section">
    <summary>Скачать поездку</summary>
    <form className="trip-download" onSubmit={download}>
      {plan.documents.length > 0 && <fieldset><legend>Билеты для скачивания</legend>
        {plan.documents.map((file) => <label key={file.id}><input type="checkbox" name="pdf" value={file.id} />{file.name}</label>)}
      </fieldset>}
      <p className="empty">План и выбранные билеты останутся в этом браузере до выхода из аккаунта или удаления копии.</p>
      <button className="light-button" disabled={pending}>{pending ? "Скачиваю…" : "Сохранить для офлайн-доступа"}</button>
    </form>
    {error && <p className="notice" role="alert">{error}</p>}
    {status && <p className="empty" role="status">{status}</p>}
    <a className="travel-link" href="/offline-trips.html">Открыть скачанные поездки</a>
  </details>;
}

export function TripWorkspace({ trip, username, selectedPlace, decisionVersion, showError, onPlace, onPickMap, onAskAssistant }: {
  trip: Trip;
  username: string;
  selectedPlace?: Place;
  decisionVersion: number;
  showError: ShowError;
  onPlace: (id: string) => void;
  onPickMap: () => void;
  onAskAssistant: (item: TripItem, revision: number) => void;
}) {
  const [plan, setPlan] = useState<Workspace | null>(null);
  const [editor, setEditor] = useState<string | null>(selectedPlace ? "new" : null);
  const [view, setView] = useState<"plan" | "today">("plan");
  const [upcoming, setUpcoming] = useState<TripItem[]>([]);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const endpoint = `/trips/${trip.id}/workspace`;

  useEffect(() => {
    const controller = new AbortController();
    api<Workspace>(endpoint, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setPlan(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    });
    return () => controller.abort();
  }, [endpoint, showError, refresh, decisionVersion, trip.start_on, trip.end_on]);
  useEffect(() => {
    let active = true;
    if (plan) void offlineStore().then((store) => {
      if (active) setUpcoming(store.todayItems(plan.items));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [plan, view]);

  async function run(action: () => Promise<void>) {
    setPending(true); setError("");
    try { await action(); }
    catch (failure) {
      showError(failure, setError);
      if (failure instanceof RequestError && failure.status === 409) setRefresh((value) => value + 1);
    } finally { setPending(false); setProgress(null); }
  }

  function change(payload: PlanChange) {
    if (!plan) return;
    void run(async () => {
      setPlan(await api<Workspace>(endpoint, { method: "PATCH", body: JSON.stringify({ ...payload, revision: plan.revision }) }));
      setEditor(null);
    });
  }

  function attach(item: TripItem, file: File) {
    void run(async () => {
      if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 5 * 1024 * 1024) {
        throw new Error("Можно прикрепить PDF до 5 МБ.");
      }
      setProgress(0);
      await uploadPdf(trip.id, item.id, file, setProgress);
      setPlan(await api<Workspace>(endpoint));
    });
  }

  if (!plan) return error ? <div>
    <p className="notice" role="alert">{error}</p>
    <button className="light-button" type="button" onClick={() => setRefresh((value) => value + 1)}>Повторить</button>
  </div> : <p className="empty" role="status">Открываю план поездки…</p>;

  const editable = plan.role !== "viewer";
  const items = view === "today" ? upcoming : plan.items;
  return <section className="trip-workspace" aria-label="План поездки">
    <div className="trip-tabs" aria-label="Вид плана">
      <button type="button" aria-pressed={view === "plan"} onClick={() => setView("plan")}>Маршрут</button>
      <button type="button" aria-pressed={view === "today"} onClick={() => setView("today")}>Сегодня</button>
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {progress !== null && <p className="empty" role="status">Загружаю PDF · {progress}%</p>}
    {view === "plan" && plan.checks.length > 0 && <details className="trip-workspace-section" open>
      <summary>Проверить перед поездкой</summary>
      <ul className="trip-checks">{plan.checks.map((check) => <li key={check}>{check}</li>)}</ul>
    </details>}
    {items.length > 0 ? <ol className="trip-workspace-list">
      {items.map((item, index) => {
        const file = plan.documents.find(({ item_id }) => item_id === item.id);
        const source = item.source_url && externalUrl(item.source_url);
        return <li key={item.id}>
          <ItemSummary item={item} />
          {item.detail && <p>{item.detail}</p>}
          <TicketDetails item={item} file={file} tripId={trip.id} />
          <div className="trip-actions">
            {item.place_id && <button className="light-button" type="button" onClick={() => onPlace(item.place_id!)}>На карте</button>}
            {source && <a className="travel-link" href={source} target="_blank" rel="noreferrer">Источник</a>}
          </div>
          {view === "plan" && editable && <details className="trip-item-settings">
            <summary>Изменить участок или билет</summary>
            <div className="trip-actions">
              <button className="light-button" type="button" disabled={pending} onClick={() => setEditor(item.id)}>Редактировать</button>
              <button className="light-button" type="button" aria-label={"Переместить выше — " + item.title} disabled={pending || index === 0}
                onClick={() => change({ action: "up", item_id: item.id })}>Выше</button>
              <button className="light-button" type="button" aria-label={"Переместить ниже — " + item.title} disabled={pending || index === items.length - 1}
                onClick={() => change({ action: "down", item_id: item.id })}>Ниже</button>
              {item.kind !== "stop" && item.kind !== "stay" && <button className="light-button" type="button"
                onClick={() => onAskAssistant(item, plan.revision)}>Подобрать замену</button>}
              <button className="light-button" type="button" disabled={pending} onClick={() => {
                if (window.confirm("Удалить участок, бронь и прикреплённый билет?")) change({ action: "remove", item_id: item.id });
              }}>Удалить участок</button>
            </div>
            {editor === item.id && <TripItemEditor item={item} startOn={trip.start_on} pending={pending}
              onPickMap={onPickMap} onCancel={() => setEditor(null)} onSave={(draft) => change({ action: "save", item_id: item.id, item: draft })} />}
            <BookingFields item={item} pending={pending}
              onSave={(booking) => change({ action: "booking", item_id: item.id, booking })} />
            <label className="trip-upload">Билет PDF до 5 МБ<input type="file" accept="application/pdf,.pdf" disabled={pending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) attach(item, file);
                event.target.value = "";
              }} /></label>
            {file && <button className="light-button" type="button" disabled={pending} onClick={() => {
              if (!window.confirm("Удалить прикреплённый билет?")) return;
              void run(async () => {
                await api(documentPath(trip.id, file.id), { method: "DELETE" });
                setPlan(await api<Workspace>(endpoint));
              });
            }}>Удалить PDF</button>}
          </details>}
        </li>;
      })}
    </ol> : <p className="empty">{view === "today" ? "На сегодня и ближайшие даты участков нет." : "В поездке пока нет участков."}</p>}
    {view === "plan" && editable && (editor === "new" ? <TripItemEditor startOn={trip.start_on} pending={pending} selectedPlace={selectedPlace}
      onPickMap={onPickMap} onCancel={() => setEditor(null)} onSave={(item) => change({ action: "save", item })} />
      : <button className="light-button" type="button" onClick={() => setEditor("new")}>Добавить участок</button>)}
    {plan.role === "owner" && <TripSharing tripId={trip.id} shared={plan.shared} showError={showError} />}
    <DownloadTrip trip={trip} plan={plan} username={username} showError={showError} />
  </section>;
}
