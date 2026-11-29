import { http, HttpResponse, type HttpResponseResolver } from "msw";
import {
  claimAdmission, holidayEvent, holidayEvents, holidayStore, holidayTrips, holidayTripStock, issueAdmission, joinQueue, position,
  queueTicket, releaseHold, replaceHold, seatMap, type HolidayState,
} from "./holiday-state";
import { isInteger, isString, mockMember, noContent, problem, requestObject, type Schemas } from "./mock-http";

export { resetHolidayMock } from "./holiday-state";

const path = "*/api/holiday/events";
const event = path + "/:eventId";
const queue = event + "/queue-tickets";
const ticket = queue + "/:ticketId";
const trips = event + "/trips";
const trip = trips + "/:tripId";
type Context = Parameters<HttpResponseResolver>[0];
type Admission = Exclude<ReturnType<typeof claimAdmission>, string>;

function admitted(run: (
  context: Context, state: HolidayState, entry: Admission,
  body: Record<string, unknown> | null,
) => Response, { needsBody = false, canReplaceWindow = false } = {}): HttpResponseResolver {
  return async (context) => {
    const member = await mockMember(context.request);
    if (!member) return problem(401, "INVALID_TOKEN");
    const eventId = String(context.params.eventId);
    const { headers } = context.request;
    const body = needsBody ? await requestObject(context.request) : null;
    return holidayStore.update((state) => {
      if (!holidayEvent(state, eventId)) return problem(404, "EVENT_NOT_FOUND");
      const entry = claimAdmission(state, eventId, headers.get("X-Holiday-Admission"), headers.get("X-Holiday-Window"),
        member.id, canReplaceWindow ? headers.get("X-Holiday-Abandoned-Window") : undefined);
      if (entry === "OTHER_WINDOW") return problem(409, entry);
      if (entry === "ADMISSION_EXPIRED") return problem(410, entry);
      return run(context, state, entry, body);
    });
  };
}

type Seat = Schemas["HolidaySeatSelection"];
function seatsToHold(body: Record<string, unknown> | null): Seat[] | "SEAT_LIMIT_EXCEEDED" | "INVALID_SEATS" {
  if (!body || Object.keys(body).length !== 1 || !Array.isArray(body.seats) || !body.seats.length) return "INVALID_SEATS";
  if (body.seats.length > 4) return "SEAT_LIMIT_EXCEEDED";
  const seats: Seat[] = [];
  const keys = new Set<string>();
  for (const raw of body.seats as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== 2
      || !("coach" in raw) || !("seatId" in raw) || !isInteger(raw.coach, 1) || !isString(raw.seatId)) return "INVALID_SEATS";
    const key = raw.coach + ":" + raw.seatId;
    if (keys.has(key)) return "INVALID_SEATS";
    keys.add(key);
    seats.push({ coach: raw.coach, seatId: raw.seatId });
  }
  return seats;
}

function lookupTrip(id: unknown, entry: Admission) {
  return holidayTrips(entry.serviceDate).find((row) => row.id === id);
}

export const holidayHandlers = [
  http.get(path, () => holidayStore.read((state) =>
    HttpResponse.json({ items: holidayEvents(state) } satisfies Schemas["HolidayEvents"]),
  )),
  http.get(event, ({ params }) => holidayStore.read((state) => {
    const item = holidayEvent(state, String(params.eventId));
    return item ? HttpResponse.json(item) : problem(404, "EVENT_NOT_FOUND");
  })),
  http.post(queue, ({ params }) => holidayStore.update((state) => {
    const item = holidayEvent(state, String(params.eventId));
    if (!item) return problem(404, "EVENT_NOT_FOUND");
    if (item.status !== "OPEN") return problem(409, "EVENT_NOT_OPEN");
    return HttpResponse.json(joinQueue(state, item.id), { status: 201 });
  })),
  http.get(ticket, ({ params }) => holidayStore.read((state) => {
    const row = queueTicket(state, String(params.eventId), String(params.ticketId));
    if (!row) return problem(404, "QUEUE_TICKET_NOT_FOUND");
    const snapshot = position(state, row);
    return snapshot ? HttpResponse.json(snapshot) : problem(410, "QUEUE_TICKET_EXPIRED");
  })),
  http.post(ticket + "/admission", ({ params }) => holidayStore.update((state) => {
    const row = queueTicket(state, String(params.eventId), String(params.ticketId));
    const item = holidayEvent(state, String(params.eventId));
    if (!row || !item) return problem(404, "QUEUE_TICKET_NOT_FOUND");
    const result = issueAdmission(state, row, item);
    if (result === "QUEUE_TICKET_EXPIRED") return problem(410, result);
    return result === "NOT_YOUR_TURN" ? problem(409, result) : HttpResponse.json(result);
  })),
  http.get(trips, admitted((_, state, entry) =>
    HttpResponse.json({ items: holidayTripStock(state, entry.serviceDate) } satisfies Schemas["HolidayTrips"]), { canReplaceWindow: true },
  )),
  http.get(trip + "/seats", admitted(({ params }, state, entry) => {
    const item = lookupTrip(params.tripId, entry);
    if (!item) return problem(404, "TRIP_NOT_FOUND");
    const map = seatMap(state, item, entry.token);
    const hasSeats = map.coaches.some((coach) => coach.remaining > 0 || coach.seats.some((seat) => seat.status === "HELD_BY_YOU"));
    if (!hasSeats) return problem(409, "SOLD_OUT");
    entry.seatSelectionAt ??= Date.now();
    return HttpResponse.json(map);
  })),
  http.put(trip + "/hold", admitted(({ params }, state, entry, body) => {
    const item = lookupTrip(params.tripId, entry);
    if (!item) return problem(404, "TRIP_NOT_FOUND");
    const seats = seatsToHold(body);
    if (seats === "INVALID_SEATS") return problem(400, seats);
    if (seats === "SEAT_LIMIT_EXCEEDED") return problem(409, seats);
    const result = replaceHold(state, entry, item, seats);
    if (result === "INVALID_SEATS") return problem(400, result);
    return result === "SOLD_OUT" ? problem(409, result) : HttpResponse.json(result);
  }, { needsBody: true })),
  http.delete(trip + "/hold", admitted(({ params }, state, entry) => {
    const item = lookupTrip(params.tripId, entry);
    if (!item) return problem(404, "TRIP_NOT_FOUND");
    releaseHold(state, entry, item);
    return noContent();
  })),
];
