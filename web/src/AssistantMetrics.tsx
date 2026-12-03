import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReplyMetrics } from "./assistantApi";

const number = new Intl.NumberFormat("ru");
const seconds = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const duration = (ms: number) => `${seconds.format(ms / 1000)} с`;
const toolNames: Record<string, string> = {
  check_entry_rules: "Проверка условий въезда",
  find_airports: "Поиск аэропортов",
  find_flights: "Поиск перелётов",
  find_places: "Поиск мест",
  show_itinerary: "Сборка маршрута",
  read_page: "Открытие страницы",
  search_web: "Веб-поиск",
};

export function AssistantMetrics({ metrics, startedAt, status }: {
  metrics?: ReplyMetrics | null;
  startedAt?: number;
  status?: string;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (startedAt === undefined) return;
    const tick = () => setElapsed(performance.now() - startedAt);
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const running = startedAt !== undefined;
  const tokens = metrics?.tokens;
  const tools = metrics?.tools ?? [];
  const totals = <span className="assistant-metric-values" aria-live="off">
    <span>Время <b>{duration(running ? elapsed : metrics?.elapsed_ms ?? 0)}</b></span>
    <span>Токены <b>{tokens ? `${number.format(tokens.total_tokens)}${metrics?.partial_tokens ? "+" : ""}` : "—"}</b></span>
    <span>Вызовы <b>{tools.length}</b></span>
  </span>;
  return <div className={running ? "assistant-metrics assistant-metrics-running" : "assistant-metrics"}>
    {running && <p className="assistant-progress" role="status">
      <LoaderCircle size={15} className="spin" /> {status || "Пишу ответ…"}
    </p>}
    {tokens || tools.length ? <details>
      <summary>{totals}</summary>
      {tokens && <p className="assistant-token-detail">
        Вход {number.format(tokens.input_tokens)} · Выход {number.format(tokens.output_tokens)}
        {metrics?.partial_tokens && <span> · Частичные данные</span>}
      </p>}
      {tools.length > 0 && <ol className="assistant-tool-list" aria-label="Вызовы инструментов">
        {tools.map((tool, index) => <li key={index}>
          <span>{toolNames[tool.name] ?? "Инструмент"}</span>
          <span>{tool.elapsed_ms === null ? "Выполняется…" : duration(tool.elapsed_ms)}</span>
        </li>)}
      </ol>}
    </details> : totals}
  </div>;
}
