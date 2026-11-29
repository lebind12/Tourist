import type { HolidayEvent, Ticket } from "./data";

const eventUrl = (eventId: string) => `/api/holiday/events/${encodeURIComponent(eventId)}`;

export async function readEvent(eventId: string, signal: AbortSignal): Promise<HolidayEvent | undefined> {
  const response = await fetch(eventUrl(eventId), { signal });
  if (response.ok) return response.json();
}

type QueueEntry = { kind: "joined"; ticket: Ticket } | { kind: "not-open" } | { kind: "failed" };

export async function requestQueueTicket(eventId: string): Promise<QueueEntry> {
  const response = await fetch(eventUrl(eventId) + "/queue-tickets", { method: "POST" });
  if (response.status === 201) return { kind: "joined", ticket: await response.json() };
  return { kind: response.status === 409 ? "not-open" : "failed" };
}
