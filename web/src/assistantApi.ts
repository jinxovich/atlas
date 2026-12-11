import { apiResponse, type Place } from "./api";
import type { FlightComparison, FlightResults } from "./FlightsPanel";

export interface Citation {
  title: string;
  url: string;
  end: number | null;
}

export interface FlightCard {
  origin: string;
  destination: string;
  departure: string;
  return_on: string | null;
  adults: number;
  results: FlightResults;
  comparison?: FlightComparison | null;
}

export interface TransportLeg {
  mode: "flight" | "train" | "car" | "bus" | "ferry" | "walk" | "other";
  origin: string;
  destination: string;
  departure_on: string | null;
  detail: string;
  border_crossing: string | null;
  source_url: string | null;
  schedule_on_date: boolean;
  road: { distance: number; time: number; ferry: boolean } | null;
  road_url: string | null;
  crosses_border: boolean;
}

export interface Itinerary {
  title: string;
  days: {
    title: string;
    stops: {
      name: string;
      detail: string;
      place_id: string | null;
      photo_title: string | null;
      transfers?: TransportLeg[];
    }[];
  }[];
}

export interface RouteLeg extends TransportLeg {
  departure_at: string | null;
  arrival_at: string | null;
  departure_airport: string | null;
  arrival_airport: string | null;
  cached_minutes: number | null;
  cached_transfers: number | null;
}

export interface RouteOption {
  title: string;
  directions: {
    legs: RouteLeg[];
    timing: {
      minutes: number | null;
      overnight_connection: boolean | null;
      airport_change: boolean | null;
      needs_check: boolean;
    };
  }[];
}

export interface ReplyMetrics {
  elapsed_ms: number;
  tokens: { input_tokens: number; output_tokens: number; total_tokens: number } | null;
  partial_tokens: boolean;
  tools: { name: string; elapsed_ms: number | null }[];
}

export interface Reply {
  text: string;
  citations: Citation[];
  flights: FlightCard[];
  itinerary: Itinerary | null;
  route_options?: RouteOption[];
  metrics?: ReplyMetrics | null;
}

export interface Turn {
  id: string;
  message: string;
  place: Place | null;
  places?: Place[];
  reply: Reply;
}

export interface ChatHistory {
  enabled: boolean;
  turns: Turn[];
  has_older: boolean;
}

export interface Conversation {
  id: string | null;
  title: string;
}

export interface OutgoingMessage {
  id: string;
  message: string;
  place_ids: string[];
  conversation_id: string | null;
}

export function chatHistoryPath(conversationId: string | null, before?: string) {
  const query = new URLSearchParams();
  if (conversationId) query.set("conversation_id", conversationId);
  if (before) query.set("before", before);
  return query.size ? `/assistant?${query}` : "/assistant";
}

type Progress = { type: "status" | "delta"; text: string } | { type: "metrics"; metrics: ReplyMetrics };
type ChatEvent = Progress | { type: "error"; text: string } | { type: "done"; turn: Turn };

export async function sendMessage(
  message: OutgoingMessage,
  signal: AbortSignal,
  onProgress: (progress: Progress) => void,
): Promise<Turn> {
  const response = await apiResponse("/assistant", {
    method: "POST",
    body: JSON.stringify({ ...message, stream_metrics: true }),
    headers: { Accept: "text/event-stream" },
    signal,
  });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Сервер не открыл поток ответа.");
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";
      for (const event of events) {
        if (!event.startsWith("data: ")) continue;
        const update: ChatEvent = JSON.parse(event.slice(6));
        if (update.type === "done") return update.turn;
        if (update.type === "error") throw new Error(update.text);
        if (update.type === "status" || update.type === "delta" || update.type === "metrics") onProgress(update);
      }
      if (done) throw new Error("Ответ прервался. Попробуй отправить ещё раз.");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
