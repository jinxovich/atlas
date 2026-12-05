export type Kind = "country" | "region" | "city" | "airport";

export interface Place {
  id: string;
  kind: Kind;
  name: string;
  name_local: string | null;
  country_id: string | null;
  country_name: string | null;
  region_id: string | null;
  latitude: number;
  longitude: number;
  code: string | null;
}

export interface VisitDetails {
  date: string | null;
  end_date: string | null;
  note: string | null;
}

export interface Visit extends VisitDetails {
  id: string;
}

export interface JournalEntry {
  place: Place & { atlas_listed?: boolean };
  marked: boolean;
  visits: Visit[];
}

export interface Journal {
  entries: JournalEntry[];
  visited_ids: string[];
  counts: Record<Kind, number>;
}

export const emptyJournal: Journal = {
  entries: [],
  visited_ids: [],
  counts: { country: 0, region: 0, city: 0, airport: 0 },
};

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function apiResponse(path: string, request: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch("/api" + path, {
      ...request,
      headers: { ...(request.body ? { "Content-Type": "application/json" } : {}), ...request.headers },
    });
  } catch (error) {
    if (request.signal?.aborted) throw error;
    throw new Error("Не удалось связаться с журналом. Проверь соединение.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    let message = typeof body?.detail === "string" ? body.detail : "Не удалось выполнить запрос.";
    if (response.status === 422 && typeof body?.detail !== "string") message = "Проверь введённые данные.";
    throw new RequestError(message, response.status);
  }
  return response;
}

export async function api<T>(path: string, request: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, request);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function placeName(place: Pick<Place, "name" | "name_local">) {
  return place.name_local ?? place.name;
}

export function placeCountryName(place: Place) {
  return place.kind === "city" || place.kind === "region" ? place.country_name : null;
}

function visitDateLabel(date: string) {
  if (date.length === 4) return date;
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric", month: "long", timeZone: "UTC",
    ...(date.length === 10 ? { day: "numeric" } : {}),
  };
  return new Intl.DateTimeFormat("ru", options).format(new Date(date.length === 7 ? date + "-01" : date));
}

export function visitPeriodLabel({ date, end_date }: Pick<VisitDetails, "date" | "end_date">) {
  if (!date) return "Без даты";
  const start = visitDateLabel(date);
  return end_date && date !== end_date ? start + " — " + visitDateLabel(end_date) : start;
}
