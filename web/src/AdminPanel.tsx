import { RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { AccountsPanel, type AccountUsage } from "./AccountsPanel";
import { api } from "./api";
import "./ProfilePanel.css";
import "./AdminPanel.css";

interface Overview {
  updated_at: string;
  accounts: AccountUsage[];
  accounts_logged_in_30d: number;
  places: Record<string, number>;
  planned_trips: number;
  completed_trips: number;
  assistant_chats: number;
  assistant_30d: {
    replies: number;
    timed_replies: number;
    average_ms: number | null;
    input_tokens: number;
    output_tokens: number;
    replies_with_tokens: number;
    partial_token_replies: number;
    tool_calls: number;
  };
  integrations: {
    assistant: string | null;
    assistant_model: string | null;
    flight_prices: boolean;
    driving_estimates: boolean;
    browser_reader: boolean;
  };
}

const number = new Intl.NumberFormat("ru");
const seconds = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeStyle: "short" });

function MetricList({ values }: { values: Array<[string, ReactNode]> }) {
  return <dl className="admin-metric-list">{values.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{typeof value === "number" ? number.format(value) : value}</dd>
  </div>)}</dl>;
}

function IntegrationStatus({ enabled }: { enabled: boolean }) {
  return <span className="admin-status" data-enabled={enabled}>{enabled ? "Настроено" : "Не настроено"}</span>;
}

export function AdminPanel({ username, showError }: {
  username: string;
  showError: (error: unknown, display: (message: string) => void) => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<Overview>("/admin/overview", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setOverview(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [refresh, showError]);

  function reload() {
    setLoading(true);
    setError("");
    setRefresh((value) => value + 1);
  }

  const assistant = overview?.assistant_30d;
  const integrations = overview?.integrations;
  const accounts = overview?.accounts ?? [];
  const usage = new Map(accounts.map((account) => [account.username, account]));

  return <section className="profile-page admin-page" aria-labelledby="admin-title">
    <header className="admin-heading">
      <div>
        <h1 id="admin-title">Панель управления</h1>
        {overview && <p>Обновлено <time dateTime={overview.updated_at}>{time.format(new Date(overview.updated_at))}</time></p>}
      </div>
      <button type="button" className="light-button" disabled={loading} onClick={reload}>
        <RefreshCw size={16} aria-hidden="true" /> Обновить сводку
      </button>
    </header>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading && !overview && <p className="empty" role="status">Загружаю сводку…</p>}
    {overview && assistant && integrations && <>
      <dl className="admin-totals" aria-label="Сводка по атласу">
        {[
          ["Аккаунты", accounts.length],
          ["Входили за 30 дней", overview.accounts_logged_in_30d],
          ["Визиты", accounts.reduce((total, account) => total + account.visits, 0)],
          ["Поездки", overview.planned_trips + overview.completed_trips],
          ["Ответы ИИ за 30 дней", assistant.replies],
        ].map(([label, value]) => <div key={label}>
          <dt>{label}</dt><dd>{number.format(Number(value))}</dd>
        </div>)}
      </dl>
      <div className="admin-grid">
        <section className="profile-card" aria-labelledby="admin-atlas">
          <h2 id="admin-atlas">Атлас и поездки</h2>
          <MetricList values={[
            ["Страны и территории", overview.places.country ?? 0], ["Регионы", overview.places.region ?? 0],
            ["Города", overview.places.city ?? 0], ["Аэропорты", overview.places.airport ?? 0],
            ["Отметки на карте", accounts.reduce((total, account) => total + account.marks, 0)],
            ["Закладки", accounts.reduce((total, account) => total + account.bookmarks, 0)],
            ["Запланировано", overview.planned_trips], ["Завершено", overview.completed_trips],
          ]} />
        </section>
        <section className="profile-card" aria-labelledby="admin-assistant">
          <h2 id="admin-assistant">Trip Supporter</h2>
          <MetricList values={[
            ["Сохранённые отдельные чаты", overview.assistant_chats],
            ["Среднее время ответа за 30 дней", assistant.average_ms === null ? "—" : seconds.format(assistant.average_ms / 1000) + " с"],
            ["Ответы с замером времени", assistant.timed_replies],
            ["Вызовы инструментов за 30 дней", assistant.tool_calls],
            ["Входные токены за 30 дней", assistant.replies_with_tokens ? assistant.input_tokens : "—"],
            ["Выходные токены за 30 дней", assistant.replies_with_tokens ? assistant.output_tokens : "—"],
            ["Ответы с частичным учётом токенов", assistant.partial_token_replies],
          ]} />
        </section>
        <section className="profile-card" aria-labelledby="admin-integrations">
          <h2 id="admin-integrations">Подключения</h2>
          <MetricList values={[
            ["Модель", integrations.assistant && integrations.assistant_model
              ? integrations.assistant + " · " + integrations.assistant_model
              : <IntegrationStatus enabled={false} />],
            ["Цены Aviasales", <IntegrationStatus enabled={integrations.flight_prices} />],
            ["Расчёт маршрута Geoapify", <IntegrationStatus enabled={integrations.driving_estimates} />],
            ["Чтение сайтов в Chromium", <IntegrationStatus enabled={integrations.browser_reader} />],
          ]} />
        </section>
      </div>
    </>}
    <AccountsPanel username={username} usage={usage} onAccountCreated={reload} showError={showError} />
  </section>;
}
