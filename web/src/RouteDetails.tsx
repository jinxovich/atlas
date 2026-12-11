import type { RouteOption } from "./assistantApi";
import { TransferCard } from "./ItineraryDays";

const localDay = new Intl.DateTimeFormat("ru", {
  day: "numeric", month: "short", timeZone: "UTC",
});

function localTime(stamp: string) {
  const date = localDay.format(new Date(stamp.slice(0, 10) + "T00:00:00Z"));
  return date + ", " + stamp.slice(11, 16);
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours && remainder ? `${hours} ч ${remainder} мин`
    : hours ? `${hours} ч` : `${minutes} мин`;
}

export function RouteDetails({ option, expanded = false }: { option: RouteOption; expanded?: boolean }) {
  return <div className="route-details">
    {option.directions.map(({ legs, timing }, index) => <section key={index} className="route-direction">
      <h5>{index === 0 ? "Туда" : "Обратно"} · {legs[0].origin} → {legs[legs.length - 1].destination}</h5>
      <p className="route-time">
        {timing.minutes === null ? "Полное время в пути требует проверки"
          : `${timing.needs_check ? "Около " : ""}${duration(timing.minutes)} в пути`}
      </p>
      <ul className="route-notes">
        {timing.overnight_connection && <li>Стыковка на следующий день</li>}
        {timing.airport_change && <li>Смена аэропорта</li>}
        {timing.airport_change === null && <li>Проверить, нужна ли смена аэропорта</li>}
        {timing.overnight_connection === null && legs.length > 1 && <li>Уточнить длительность стыковок</li>}
        {timing.needs_check && <li>Сверить расписание перед поездкой</li>}
      </ul>
      <details open={expanded || undefined}>
        <summary>Участки маршрута</summary>
        <ul className="route-legs">
          {legs.map((leg, legIndex) => <TransferCard leg={leg} key={legIndex}>
            {leg.departure_at && <p>
              Отправление {localTime(leg.departure_at)}
              {leg.arrival_at && ` · прибытие ${localTime(leg.arrival_at)}`}
            </p>}
            {!!leg.cached_minutes && <p>
              {duration(leg.cached_minutes)} в пути
              {leg.cached_transfers === 0 && " · прямой рейс"}
              {!!leg.cached_transfers && ` · Пересадок ${leg.cached_transfers}`}
            </p>}
          </TransferCard>)}
        </ul>
      </details>
    </section>)}
  </div>;
}
