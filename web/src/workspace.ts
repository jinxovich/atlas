import { api, apiResponse } from "./api";

export const itemKinds = {
  stop: "Остановка", stay: "Ночлег", flight: "Самолёт", train: "Поезд",
  car: "Автомобиль", bus: "Автобус", ferry: "Паром", walk: "Пешком", other: "Переезд",
};

export interface SharedItem {
  kind: keyof typeof itemKinds;
  title: string;
  day: string | null;
  start_at: string | null;
  end_at: string | null;
  origin: string;
  destination: string;
}

export interface ItemDraft extends SharedItem {
  place_id: string | null;
  detail: string;
}

export interface Booking {
  provider: string;
  reference: string;
  address: string;
  note: string;
}

export interface TripItem extends ItemDraft {
  id: string;
  source_url: string | null;
  schedule_on_date: boolean;
  booking: Booking | null;
}

export interface TripDocument {
  id: string;
  item_id: string;
  name: string;
  size: number;
}

export type MemberRole = "viewer" | "editor";
export type TripRole = MemberRole | "owner";

export interface Workspace {
  role: TripRole;
  revision: number;
  items: TripItem[];
  documents: TripDocument[];
  checks: string[];
  shared: boolean;
}

export interface PlanChange {
  action: "save" | "booking" | "up" | "down" | "remove" | "replace";
  item_id?: string;
  item?: ItemDraft;
  booking?: Booking | null;
  turn_id?: string;
  option?: number;
}

export interface OfflineTrip {
  id: string;
  title: string;
  saved_at: string;
  items: TripItem[];
  files: { item_id: string; name: string; blob: Blob }[];
}

interface OfflineStore {
  setOwner(username: string | null): Promise<void>;
  saveTrip(owner: string, trip: OfflineTrip): Promise<void>;
  removeTrip(id: string): Promise<void>;
  todayItems<T extends SharedItem>(items: T[], now?: Date): T[];
}

const offlineModule = "/offline-store.js";
export const offlineStore = () => import(/* @vite-ignore */ offlineModule) as Promise<OfflineStore>;

export function itemDate(item: SharedItem) {
  return item.start_at?.slice(0, 10) ?? item.day;
}

export function itemTime(value: string) {
  const date = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(value.slice(0, 10) + "T00:00:00Z"));
  return date + ", " + value.slice(11, 16);
}

export function documentPath(tripId: string, fileId: string) {
  return `/trips/${tripId}/documents/${fileId}`;
}

export async function uploadPdf(tripId: string, itemId: string, file: File, progress: (value: number) => void) {
  const started = await api<{ id: string; chunk_size: number }>(`/trips/${tripId}/documents`, {
    method: "POST", body: JSON.stringify({ item_id: itemId, name: file.name, size: file.size }),
  });
  const path = documentPath(tripId, started.id);
  try {
    for (let offset = 0; offset < file.size; offset += started.chunk_size) {
      await apiResponse(`${path}/parts/${offset / started.chunk_size}`, {
        method: "PUT", headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, offset + started.chunk_size),
      });
      progress(Math.min(100, Math.round(100 * (offset + started.chunk_size) / file.size)));
    }
  } catch (error) {
    // Abandoned uploads also expire server-side.
    void api(path, { method: "DELETE" }).catch(() => undefined);
    throw error;
  }
  return api<TripDocument>(path, { method: "PUT" });
}
