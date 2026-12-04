import { RefreshCw, UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";

interface AccountSummary {
  username: string;
  created_at: string | null;
  last_login_at: string | null;
}

interface ActivityPage {
  events: {
    id: number;
    username: string;
    action: "visit_added" | "trip_created";
    occurred_at: string;
  }[];
  next_before: number | null;
}

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

function timestamp(value: string) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function ActivityPanel({ showError }: {
  showError: (error: unknown, display: (message: string) => void) => void;
}) {
  const [page, setPage] = useState<ActivityPage | null>(null);
  const [request, setRequest] = useState<{ before?: number }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = request.before ? `?before=${request.before}` : "";
    api<ActivityPage>(`/accounts/activity${query}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setPage((current) => ({
        events: request.before ? [...(current?.events ?? []), ...result.events] : result.events,
        next_before: result.next_before,
      }));
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [request, showError]);

  function load(before?: number) {
    setLoading(true);
    setError("");
    setRequest({ before });
  }

  return <section className="profile-card accounts-card" aria-labelledby="activity-title">
    <div className="accounts-heading">
      <h2 id="activity-title">Действия пользователей</h2>
      <button type="button" className="light-button" disabled={loading} onClick={() => load()}>
        <RefreshCw size={16} aria-hidden="true" /> Обновить действия
      </button>
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading && <p className="empty" role="status">Загружаю действия…</p>}
    {page && (page.events.length === 0 ? <p className="empty">Действий пока нет.</p> :
      <table className="accounts-table">
        <thead><tr><th scope="col">Логин</th><th scope="col">Действие</th><th scope="col">Когда</th></tr></thead>
        <tbody>{page.events.map((event) => <tr key={event.id}>
          <th scope="row">{event.username}</th>
          <td>{event.action === "visit_added" ? "Добавление визита" : "Создание поездки"}</td>
          <td>{timestamp(event.occurred_at)}</td>
        </tr>)}</tbody>
      </table>)}
    {page?.next_before != null && <button type="button" className="light-button account-activity-more"
      disabled={loading} onClick={() => load(page.next_before ?? undefined)}>Показать более ранние действия</button>}
  </section>;
}

export function AccountsPanel({ ownerUsername, showError }: {
  ownerUsername: string;
  showError: (error: unknown, display: (message: string) => void) => void;
}) {
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [createError, setCreateError] = useState("");
  const [created, setCreated] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<AccountSummary[]>("/accounts", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setAccounts(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setLoadError);
    });
    return () => controller.abort();
  }, [refresh, showError]);

  function reload() {
    setLoadError("");
    setAccounts(null);
    setRefresh((value) => value + 1);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setCreateError("");
    setCreated("");
    setCreating(true);
    try {
      const account = await api<AccountSummary>("/accounts", {
        method: "POST",
        body: JSON.stringify({ username: fields.get("username"), password: fields.get("password") }),
      });
      form.reset();
      setCreated(account.username);
      reload();
    } catch (failure) {
      showError(failure, setCreateError);
    } finally {
      setCreating(false);
    }
  }

  const loading = accounts === null && !loadError;

  return <><section className="profile-card accounts-card" aria-labelledby="accounts-title">
    <div className="accounts-heading">
      <h2 id="accounts-title">Пользователи{accounts && ` · ${accounts.length}`}</h2>
      <button type="button" className="light-button" disabled={loading || creating} onClick={reload}>
        <RefreshCw size={16} aria-hidden="true" /> Обновить список
      </button>
    </div>
    {loadError && <p className="notice" role="alert">{loadError}</p>}
    {loading && <p className="empty" role="status">Загружаю пользователей…</p>}
    {accounts && <table className="accounts-table">
      <thead><tr><th scope="col">Логин</th><th scope="col">Создан</th><th scope="col">Последний вход</th></tr></thead>
      <tbody>{accounts.map((account) => <tr key={account.username}>
        <th scope="row">{account.username}{account.username === ownerUsername && <small>Владелец</small>}</th>
        <td>{account.created_at ? timestamp(account.created_at) : "Нет данных"}</td>
        <td>{account.last_login_at ? timestamp(account.last_login_at) : account.created_at ? "Ещё не входил" : "Нет данных"}</td>
      </tr>)}</tbody>
    </table>}

    <form className="visit-form profile-form accounts-form" onSubmit={create} aria-labelledby="create-account-title">
      <h3 id="create-account-title">Новый аккаунт</h3>
      <div className="profile-fields">
        <label>Логин
          <input name="username" autoComplete="off" required maxLength={80} disabled={creating} />
        </label>
        <label>Пароль
          <input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256}
            disabled={creating} aria-describedby="new-account-password-hint" />
          <small id="new-account-password-hint">От 12 символов</small>
        </label>
      </div>
      {createError && <p className="notice" role="alert">{createError}</p>}
      <div className="profile-actions">
        <button type="submit" className="primary" disabled={creating || loading}>
          <UserPlus size={17} aria-hidden="true" /> {creating ? "Создаю…" : "Создать аккаунт"}
        </button>
        <span className="profile-saved" role="status">{created && `Аккаунт ${created} создан`}</span>
      </div>
    </form>
  </section>
  <ActivityPanel showError={showError} />
  </>;
}
