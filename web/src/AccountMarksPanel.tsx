import { useEffect, useState } from "react";
import { api, placeName, visitPeriodLabel, type Place, type Visit } from "./api";
import { kinds } from "./PlaceIcon";
import { SelectField } from "./SelectField";

interface AccountMark {
  place: Pick<Place, "id" | "kind" | "name" | "name_local" | "code">;
  marked: boolean;
  visits: Pick<Visit, "id" | "date" | "end_date">[];
}

type ShowError = (error: unknown, display: (message: string) => void) => void;

function AccountMarks({ username, showError }: { username: string; showError: ShowError }) {
  const [marks, setMarks] = useState<AccountMark[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ username });
    api<AccountMark[]>(`/admin/marks?${query}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setMarks(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    });
    return () => controller.abort();
  }, [username, retry, showError]);

  if (error) return <>
    <p className="notice" role="alert">{error}</p>
    <button type="button" className="light-button" onClick={() => {
      setError("");
      setRetry((value) => value + 1);
    }}>Повторить</button>
  </>;
  if (!marks) return <p className="empty" role="status">Загружаю отметки…</p>;
  if (!marks.length) return <p className="empty" role="status">У пользователя пока нет отметок и визитов.</p>;

  return <table className="accounts-table admin-marks-table">
    <thead><tr><th scope="col">Место</th><th scope="col">Отметка и визиты</th></tr></thead>
    <tbody>{marks.map(({ place, marked, visits }) => <tr key={place.id}>
      <th scope="row">{placeName(place)}
        <small>{[kinds[place.kind].singular, place.code].filter(Boolean).join(" · ")}</small>
      </th>
      <td>
        {marked && <div>Отмечено на карте</div>}
        {visits.map((visit) => <div key={visit.id}>{visitPeriodLabel(visit)}</div>)}
      </td>
    </tr>)}</tbody>
  </table>;
}

export function AccountMarksPanel({ usernames, showError }: { usernames: string[]; showError: ShowError }) {
  const [selected, setSelected] = useState("");
  const username = usernames.includes(selected) ? selected : "";

  return <section className="profile-card accounts-card" aria-labelledby="account-marks-title">
    <h2 id="account-marks-title">Отметки пользователей</h2>
    <div className="profile-form accounts-login">
      <SelectField label="Пользователь" value={username} onChange={setSelected} searchable
        options={[{ value: "", label: "Выбери пользователя" },
          ...usernames.map((name) => ({ value: name, label: name }))]} />
    </div>
    {username && <AccountMarks key={username} username={username} showError={showError} />}
  </section>;
}
