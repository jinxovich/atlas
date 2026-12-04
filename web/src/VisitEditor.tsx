import { X } from "lucide-react";
import type { FormEvent } from "react";
import type { Visit, VisitDetails } from "./api";

type DateMode = "day" | "month" | "year" | "range" | "undated";

function initialMode(visit: VisitDetails | null): DateMode {
  if (!visit) return "day";
  if (visit.end_date) return "range";
  if (!visit.date) return "undated";
  if (visit.date.length === 4) return "year";
  if (visit.date.length === 7) return "month";
  return "day";
}

export interface DraftVisit {
  id: string;
  isNew: boolean;
  mode: DateMode;
  day: string;
  month: string;
  year: string;
  endDate: string;
  note: string;
}

export function visitDraft(visit: Visit | null = null): DraftVisit {
  const date = visit?.date ?? "";
  return {
    id: visit?.id ?? crypto.randomUUID(),
    isNew: !visit,
    mode: initialMode(visit),
    day: date.length === 10 ? date : "",
    month: date.length >= 7 ? date.slice(0, 7) : "",
    year: date.slice(0, 4),
    endDate: visit?.end_date ?? "",
    note: visit?.note ?? "",
  };
}

interface Props {
  draft: DraftVisit;
  pending: boolean;
  onChange: (draft: DraftVisit) => void;
  onSave: (visit: VisitDetails) => void;
  onCancel: () => void;
}

export function VisitEditor({ draft, pending, onChange, onSave, onCancel }: Props) {
  const { mode, day, month, year, endDate, note } = draft;
  const date = mode === "undated" ? null : mode === "year" ? year : mode === "month" ? month : day;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      date,
      end_date: mode === "range" ? endDate : null,
      note: note.trim() || null,
    });
  }

  return <form className="visit-form visit-editor" onSubmit={submit}>
    <label>Когда был визит
      <select autoFocus value={mode} disabled={pending}
        onChange={(event) => {
          const next = event.target.value as DateMode;
          onChange({
            ...draft,
            mode: next,
            month: next === "month" && date?.length === 10 ? date.slice(0, 7) : month,
            year: next === "year" && date ? date.slice(0, 4) : year,
          });
        }}>
        <option value="day">Конкретный день</option>
        <option value="range">Период</option>
        <option value="month">Месяц и год</option>
        <option value="year">Только год</option>
        <option value="undated">Без даты</option>
      </select>
    </label>
    {(mode === "day" || mode === "range") && <label>{mode === "range" ? "Начало визита" : "Дата визита"}
      <input type="date" min="0001-01-01" max="9999-12-31" required value={day} disabled={pending}
        placeholder="ГГГГ-ММ-ДД" pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}"
        onInput={(event) => onChange({ ...draft, day: event.currentTarget.value })} />
    </label>}
    {mode === "range" && <label>Окончание визита
      <input type="date" min={day || "0001-01-01"} max="9999-12-31" required value={endDate} disabled={pending}
        placeholder="ГГГГ-ММ-ДД" pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}"
        onInput={(event) => onChange({ ...draft, endDate: event.currentTarget.value })} />
    </label>}
    {mode === "month" && <label>Месяц и год
      <input type="month" min="0001-01" max="9999-12" required value={month} disabled={pending}
        placeholder="ГГГГ-ММ" pattern="[0-9]{4}-[0-9]{2}"
        onInput={(event) => onChange({ ...draft, month: event.currentTarget.value })} />
    </label>}
    {mode === "year" && <label>Год визита
      <input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required value={year} disabled={pending}
        placeholder="ГГГГ" onChange={(event) => onChange({ ...draft, year: event.target.value })} />
    </label>}
    <label>Заметка
      <textarea rows={2} maxLength={500} value={note} disabled={pending}
        onChange={(event) => onChange({ ...draft, note: event.target.value })} />
    </label>
    <div className="visit-form-actions">
      <button className="secondary" disabled={pending} type="submit">{pending ? "Сохраняю…" : "Сохранить"}</button>
      <button className="icon-button" aria-label="Отменить" disabled={pending} type="button"
        onClick={onCancel}><X size={18} /></button>
    </div>
  </form>;
}
