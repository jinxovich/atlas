import { Copy, RefreshCw, UserPlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AccountMarksPanel } from "./AccountMarksPanel";
import { api, RequestError } from "./api";

export interface AccountUsage {
  username: string;
  marks: number;
  bookmarks: number;
  visits: number;
  trips: number;
  assistant_replies: number;
  active_sessions: number;
}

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

interface AccountCredentials {
  username: string;
  password: string;
  confirmed: boolean;
}

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

function timestamp(value: string) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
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

export function AccountsPanel({ username, usage, onAccountCreated, showError }: {
  username: string;
  usage: Map<string, AccountUsage>;
  onAccountCreated: () => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}) {
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [createError, setCreateError] = useState("");
  const [credentials, setCredentials] = useState<AccountCredentials | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);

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
    const username = new FormData(form).get("username");
    if (typeof username !== "string" || creating) return;
    const password = credentials?.username === username && !credentials.confirmed ? credentials.password : generatePassword();
    setCreateError("");
    setCopyStatus("");
    setCreating(true);
    try {
      const account = await api<AccountSummary>("/accounts", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      form.reset();
      setCredentials({ username: account.username, password, confirmed: true });
      reload();
      onAccountCreated();
    } catch (failure) {
      if (!(failure instanceof RequestError) || failure.status >= 500) {
        setCredentials({ username, password, confirmed: false });
      }
      showError(failure, setCreateError);
    } finally {
      setCreating(false);
    }
  }

  async function copyPassword() {
    if (!credentials) return;
    try {
      await navigator.clipboard.writeText(credentials.password);
      setCopyStatus("Пароль скопирован");
    } catch {
      passwordInput.current?.focus();
      passwordInput.current?.select();
      setCopyStatus("Пароль выделен. Скопируй его вручную.");
    }
  }

  const loading = accounts === null && !loadError;

  return <>
  {accounts && <AccountMarksPanel usernames={accounts.map((account) => account.username)} showError={showError} />}
  <section className="profile-card accounts-card" aria-labelledby="accounts-title">
    <div className="accounts-heading">
      <h2 id="accounts-title">Пользователи{accounts && ` · ${accounts.length}`}</h2>
      <button type="button" className="light-button" disabled={loading || creating} onClick={reload}>
        <RefreshCw size={16} aria-hidden="true" /> Обновить список
      </button>
    </div>
    {loadError && <p className="notice" role="alert">{loadError}</p>}
    {loading && <p className="empty" role="status">Загружаю пользователей…</p>}
    {accounts && <div className="accounts-table-scroll"><table className="accounts-table accounts-usage-table">
      <thead><tr>
        <th scope="col">Логин</th><th scope="col">Создан</th><th scope="col">Последний вход</th>
        <th scope="col">Отметки</th><th scope="col">Закладки</th><th scope="col">Визиты</th><th scope="col">Поездки</th>
        <th scope="col">Ответы ИИ</th><th scope="col">Сеансы</th>
      </tr></thead>
      <tbody>{accounts.map((account) => {
        const stats = usage.get(account.username);
        return <tr key={account.username}>
          <th scope="row">{account.username}{account.username === username && <small>Администратор</small>}</th>
          <td>{account.created_at ? timestamp(account.created_at) : "Нет данных"}</td>
          <td>{account.last_login_at ? timestamp(account.last_login_at) : account.created_at ? "Ещё не входил" : "Нет данных"}</td>
          <td>{stats?.marks ?? "—"}</td>
          <td>{stats?.bookmarks ?? "—"}</td>
          <td>{stats?.visits ?? "—"}</td>
          <td>{stats?.trips ?? "—"}</td>
          <td>{stats?.assistant_replies ?? "—"}</td>
          <td>{stats?.active_sessions ?? "—"}</td>
        </tr>;
      })}</tbody>
    </table></div>}

    <form className="visit-form profile-form accounts-form" onSubmit={create} aria-labelledby="create-account-title">
      <h3 id="create-account-title">Новый аккаунт</h3>
      <label className="accounts-login">Логин
        <input name="username" autoComplete="off" required maxLength={80} disabled={creating} />
      </label>
      {createError && <p className="notice" role="alert">{createError}</p>}
      <div className="profile-actions">
        <button type="submit" className="primary" disabled={creating || loading}>
          <UserPlus size={17} aria-hidden="true" /> {creating ? "Создаю…" : "Создать аккаунт"}
        </button>
      </div>
    </form>
    {credentials && <div className="visit-form profile-form accounts-form account-credentials">
      <p className="profile-saved" role="status">{credentials.confirmed ? `Аккаунт ${credentials.username} создан` :
        `Создание аккаунта ${credentials.username} не подтверждено. Проверь список пользователей.`}</p>
      <label htmlFor="generated-account-password">Пароль аккаунта
        <input id="generated-account-password" ref={passwordInput} value={credentials.password} readOnly
          autoComplete="off" spellCheck={false} aria-describedby="generated-account-password-hint" />
      </label>
      <div className="profile-actions">
        <button type="button" className="light-button" disabled={creating} onClick={copyPassword}>
          <Copy size={16} aria-hidden="true" /> Скопировать пароль
        </button>
        <span className="profile-saved" role="status">{copyStatus}</span>
      </div>
      <small id="generated-account-password-hint">Скопируй пароль, прежде чем создавать следующий аккаунт или закрывать раздел.</small>
    </div>}
  </section>
  <ActivityPanel showError={showError} />
  </>;
}
