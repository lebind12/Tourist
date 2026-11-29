import { holidayTripDate, previewOpensAt, previewServiceDate, previewStatus } from "./holiday-calendar";
import { shiftDate, today, type Schemas } from "./mock-http";
import { sharedMockState } from "./shared-mock-state";
import { scheduledTrip, stopsById, timetable } from "./transport-state";

export const queuePollMs = 2000;
const pendingMs = 10_000;
const admissionMs = 600_000;
const holdMs = 300_000;
const admissionRate = 25;
const admissionCapacity = 50;

type Event = Schemas["HolidayEvent"];
type Position = Schemas["HolidayQueuePosition"];
type Entry = Schemas["HolidayAdmission"];
type Hold = Schemas["HolidayHold"];
type Trip = Schemas["HolidayTrip"];
type Seat = Schemas["HolidaySeat"];
type Coach = Schemas["HolidayCoach"];
type SeatSelection = Schemas["HolidaySeatSelection"];
type Traffic = Schemas["AdminTrafficRun"];
type QueueTicket = {
  id: string; sequence: number; eventId: string; eligibleAt: number; joinedAt: number; initialSimulated: number;
  admission?: Admission;
};
type Admission = Entry & { serviceDate: string; queueAt: number; memberId?: string; windowId?: string; seatSelectionAt?: number; abandonedAt?: number };
type StoredHold = { admissionToken: string; departureAt: string; hold: Hold };

function initial() {
  return {
    liveOpenedAt: Math.min(Date.now() - 1000, Date.parse("2027-01-10T10:00:00+09:00")),
    lastSequence: {} as Record<string, number>,
    tickets: [] as QueueTicket[],
    holds: [] as StoredHold[],
    traffic: null as Traffic | null,
    priorTraffic: { admissionsIssued: 0, simulatedArrivals: 0, expiredAdmissions: 0 },
  };
}

export const holidayStore = sharedMockState("holiday", 3, initial);
export const resetHolidayMock = holidayStore.reset;
export type HolidayState = ReturnType<typeof initial>;
const iso = (time: number) => new Date(time).toISOString();
const admissionEndsAt = (admission: Admission) => admission.abandonedAt ?? Date.parse(admission.expiresAt);

function routes(): Event["routes"] {
  const unique = new Map<string, Event["routes"][number]>();
  for (const row of timetable) {
    if (!holidayTripDate(row.id)) continue;
    const from = stopsById.get(row.from)!;
    const to = stopsById.get(row.to)!;
    unique.set(row.from + "-" + row.to, { from: from.name, to: to.name, mode: from.mode });
  }
  return [...unique.values()];
}

export function holidayEvents(state: Readonly<HolidayState>): Event[] {
  const date = today();
  const destinations = routes();
  return [
    {
      id: "seollal", name: "2027 설 특별 예매", status: "OPEN", opensAt: iso(state.liveOpenedAt),
      travelFrom: shiftDate(date, 1), travelTo: shiftDate(date, 5), routes: destinations, maxSeats: 4,
    },
    {
      id: "seollal-preview", name: "2027 설 특별 예매 · 오픈 예정",
      status: previewStatus(), opensAt: previewOpensAt,
      travelFrom: shiftDate(previewServiceDate, 1), travelTo: shiftDate(previewServiceDate, 5), routes: destinations, maxSeats: 4,
    },
  ];
}

export const holidayEvent = (state: Readonly<HolidayState>, id: string) => holidayEvents(state).find((event) => event.id === id);

export const trafficPresets = {
  NORMAL: { targetWaiting: 300, arrivalsPerSecond: 15 },
  BUSY: { targetWaiting: 800, arrivalsPerSecond: 45 },
  OPENING: { targetWaiting: 1500, arrivalsPerSecond: 1500 },
} satisfies Record<Schemas["AdminTrafficPresetDraft"]["preset"], Pick<Traffic, "targetWaiting" | "arrivalsPerSecond">>;

export function currentTraffic(state: Readonly<HolidayState>, now = Date.now()): Traffic | null {
  const run = state.traffic;
  if (!run || run.status !== "RUNNING") return run;
  const remainingSeconds = Math.max(0, Math.ceil((Date.parse(run.endsAt) - now) / 1000));
  return remainingSeconds ? { ...run, remainingSeconds } : { ...run, remainingSeconds, status: "FINISHED", endReason: "FINISHED" };
}

export function trafficCooldown(state: Readonly<HolidayState>, now = Date.now()) {
  const run = currentTraffic(state, now);
  if (!run || run.status === "RUNNING") return null;
  const until = Date.parse(run.endsAt) + (run.endReason === "FAILED" ? 30_000 : 300_000);
  return until > now ? iso(until) : null;
}

export function startTraffic(state: HolidayState, preset: keyof typeof trafficPresets): Traffic {
  const now = Date.now();
  const previous = simulateStages(state.traffic, now);
  state.priorTraffic.admissionsIssued += previous.issued;
  state.priorTraffic.simulatedArrivals += previous.arrivals;
  state.priorTraffic.expiredAdmissions += previous.expired;
  const run: Traffic = { ...trafficPresets[preset], id: crypto.randomUUID(), preset, status: "RUNNING",
    startedAt: iso(now), endsAt: iso(now + 600_000), remainingSeconds: 600 };
  state.traffic = run;
  return run;
}

function simulatedWaiting(state: Readonly<HolidayState>, now: number) {
  const run = currentTraffic(state, now);
  if (!run || run.status !== "RUNNING") return 0;
  const seconds = Math.floor((now - Date.parse(run.startedAt)) / 1000);
  if (seconds < 0) return 0;
  const arriving = run.preset === "OPENING" ? run.targetWaiting : (seconds + 1) * run.arrivalsPerSecond;
  return Math.min(run.targetWaiting, arriving);
}

export function queueTicket(state: Readonly<HolidayState>, eventId: string, id: string) {
  return state.tickets.find((row) => row.eventId === eventId && row.id === id);
}

export function joinQueue(state: HolidayState, eventId: string): Schemas["HolidayQueueTicket"] {
  const now = Date.now();
  const id = crypto.randomUUID();
  const sequence = (state.lastSequence[eventId] ?? 0) + 1;
  const previous = state.tickets.filter((row) => row.eventId === eventId).at(-1);
  const initialSimulated = simulatedWaiting(state, now);
  const trafficDelay = Math.ceil(initialSimulated / admissionRate) * 1000;
  const eligibleAt = Math.max(now + trafficDelay, previous?.eligibleAt ?? now) + queuePollMs;
  state.tickets.push({ id, eventId, sequence, eligibleAt, joinedAt: now, initialSimulated });
  state.lastSequence[eventId] = sequence;
  return { id, sequence, pollAfterMs: queuePollMs };
}

function scheduleQueue(tickets: readonly QueueTicket[], eventId: string) {
  const releaseTimes = Array<number>(admissionCapacity).fill(0);
  let previousAt = 0;
  const schedule = new Map<string, number>();
  for (const ticket of tickets) {
    if (ticket.eventId !== eventId) continue;
    const firstFree = Math.min(...releaseTimes);
    const slot = releaseTimes.indexOf(firstFree);
    const starts = ticket.admission?.queueAt ?? Math.max(ticket.eligibleAt, firstFree, previousAt + queuePollMs);
    releaseTimes[slot] = ticket.admission ? admissionEndsAt(ticket.admission) : starts + pendingMs;
    schedule.set(ticket.id, starts);
    previousAt = starts;
  }
  return schedule;
}

function phase(ticket: QueueTicket, slotAt: number, now: number) {
  if (ticket.admission) return admissionEndsAt(ticket.admission) > now ? "ADMITTED" : "EXPIRED";
  if (now < slotAt) return "WAITING";
  return now < slotAt + pendingMs ? "ADMITTABLE" : "EXPIRED";
}

export function position(state: Readonly<HolidayState>, row: QueueTicket): Position | undefined {
  const now = Date.now();
  const schedule = scheduleQueue(state.tickets, row.eventId);
  const slotAt = schedule.get(row.id)!;
  const status = phase(row, slotAt, now);
  if (status === "EXPIRED") return;
  const wait = Math.max(0, slotAt - now);
  const peers = state.tickets.filter((other) => (schedule.get(other.id) ?? 0) > now);
  const simulated = Math.min(row.initialSimulated, Math.ceil(wait / 1000) * admissionRate);
  return {
    status,
    position: status === "WAITING" ? simulated + peers.filter((other) => other.sequence <= row.sequence).length : 0,
    behind: peers.filter((other) => other.sequence > row.sequence).length,
    estimatedSeconds: Math.ceil(wait / 1000),
    progress: 1 - wait / (slotAt - row.joinedAt),
    sampledAt: iso(now), pollAfterMs: queuePollMs,
  };
}

export function issueAdmission(state: Readonly<HolidayState>, ticket: QueueTicket, event: Event) {
  const now = Date.now();
  const queueAt = scheduleQueue(state.tickets, event.id).get(ticket.id)!;
  const status = phase(ticket, queueAt, now);
  if (status === "EXPIRED") return "QUEUE_TICKET_EXPIRED" as const;
  if (status === "WAITING") return "NOT_YOUR_TURN" as const;
  const { token, expiresAt } = ticket.admission ??= {
    token: crypto.randomUUID(), expiresAt: iso(now + admissionMs),
    serviceDate: shiftDate(event.travelFrom, -1), queueAt,
  };
  return { token, expiresAt };
}

export function claimAdmission(state: HolidayState, eventId: string, token: string | null, windowId: string | null,
  memberId: string, abandonedWindow?: string | null) {
  const now = Date.now();
  const candidates = state.tickets.flatMap((ticket) =>
    ticket.eventId === eventId && ticket.admission && admissionEndsAt(ticket.admission) > now ? [ticket.admission] : []);
  const admission = candidates.find((entry) => entry.token === token);
  if (!admission || !windowId) return "ADMISSION_EXPIRED" as const;
  if ((admission.windowId && admission.windowId !== windowId) || (admission.memberId && admission.memberId !== memberId)) {
    return "OTHER_WINDOW" as const;
  }
  const previous = candidates.find((entry) => entry.memberId === memberId && entry.token !== token);
  if (previous) {
    if (!abandonedWindow || previous.windowId !== abandonedWindow || windowId === abandonedWindow
      || admission.queueAt <= previous.queueAt) return "OTHER_WINDOW" as const;
    previous.abandonedAt = now;
  }
  admission.windowId = windowId;
  admission.memberId = memberId;
  return admission;
}

export function holidayTrips(serviceDate: string): Trip[] {
  return timetable.flatMap((row): Trip[] => {
    const date = holidayTripDate(row.id, serviceDate);
    if (!date) return [];
    const trip = scheduledTrip(row, date);
    return [{
      id: trip.id, vehicle: row.vehicle + " " + row.id.split("-")[1], mode: trip.mode,
      from: stopsById.get(row.from)!.name, to: stopsById.get(row.to)!.name,
      departureAt: trip.departureAt, arrivalAt: trip.arrivalAt, fare: row.fare, remaining: 0,
    }];
  }).sort((a, b) => a.departureAt.localeCompare(b.departureAt));
}

function availableHolds(state: Readonly<HolidayState>, trip: Trip, now = Date.now()) {
  return state.holds.filter(({ hold, departureAt }) =>
    hold.tripId === trip.id && departureAt === trip.departureAt && Date.parse(hold.expiresAt) > now);
}

function coachLayout(trip: Trip, number: number): Coach["layout"] {
  if (trip.mode === "BUS") return "BUS_1_2";
  return number === 2 ? "RAIL_2_1" : "RAIL_2_2";
}

function coachSeats(layout: Coach["layout"], number: number, trip: Trip): Seat[] {
  const columns = layout === "RAIL_2_2" ? [0, 1, 2, 3] : layout === "RAIL_2_1" ? [0, 1, 3] : [0, 2, 3];
  return Array.from({ length: 10 }, (_, index) => {
    const row = index + 1;
    const seats = layout === "BUS_1_2" && row === 10 ? [3] : columns;
    return seats.map((column, offset): Seat => {
      const id = trip.mode === "BUS" ? String(index * 3 + offset + 1) : row + "ABCD"[column];
      const stock = (row * 5 + column * 3 + number * 7) % 17;
      const status = trip.id === "ktx-107" ? "SOLD" : row <= 2 ? "AVAILABLE" : stock < 4 ? "SOLD" : stock < 7 ? "HELD" : "AVAILABLE";
      return { id, row, column, location: column === 0 || column === 3 ? "WINDOW" : "AISLE", status };
    });
  }).flat();
}

export function seatMap(state: Readonly<HolidayState>, trip: Trip, token?: string): Schemas["HolidaySeatMap"] {
  const holds = availableHolds(state, trip);
  const count = trip.mode === "BUS" ? 1 : 8;
  const coaches = Array.from({ length: count }, (_, index): Coach => {
    const number = index + 1;
    const layout = coachLayout(trip, number);
    const seats = coachSeats(layout, number, trip).map((seat): Seat => {
      const row = holds.find(({ hold }) => hold.seats.some((ref) => ref.coach === number && ref.seatId === seat.id));
      if (!row) return seat;
      return { ...seat, status: row.admissionToken === token ? "HELD_BY_YOU" : "HELD" };
    });
    return { number, layout, remaining: seats.filter(({ status }) => status === "AVAILABLE").length, seats };
  });
  return { tripId: trip.id, coaches };
}

export function holidayTripStock(state: Readonly<HolidayState>, serviceDate: string) {
  return holidayTrips(serviceDate).map((trip) => ({ ...trip,
    remaining: seatMap(state, trip).coaches.reduce((total, coach) => total + coach.remaining, 0),
  }));
}

export function replaceHold(state: HolidayState, admission: Admission, trip: Trip, seats: SeatSelection[]) {
  const map = seatMap(state, trip, admission.token);
  for (const seat of seats) {
    const target = map.coaches.find(({ number }) => number === seat.coach)?.seats.find(({ id }) => id === seat.seatId);
    if (!target) return "INVALID_SEATS" as const;
    if (target.status !== "AVAILABLE" && target.status !== "HELD_BY_YOU") return "SOLD_OUT" as const;
  }
  const existing = availableHolds(state, trip).find(({ admissionToken }) => admissionToken === admission.token)?.hold;
  const same = existing?.seats.length === seats.length
    && seats.every((seat) => existing.seats.some((ref) => ref.coach === seat.coach && ref.seatId === seat.seatId));
  if (same) return existing;
  const now = Date.now();
  state.holds = state.holds.filter(({ hold, admissionToken }) => admissionToken !== admission.token && Date.parse(hold.expiresAt) > now);
  const hold = {
    id: existing?.id ?? crypto.randomUUID(), tripId: trip.id, seats,
    expiresAt: existing?.expiresAt ?? iso(Math.min(now + holdMs, Date.parse(admission.expiresAt))),
  };
  state.holds.push({ admissionToken: admission.token, departureAt: trip.departureAt, hold });
  return hold;
}

export function releaseHold(state: HolidayState, admission: Admission, trip: Trip) {
  state.holds = state.holds.filter((row) => row.admissionToken !== admission.token || row.departureAt !== trip.departureAt || row.hold.tripId !== trip.id);
}

function simulateStages(run: Traffic | null, at: number) {
  const start = run ? Date.parse(run.startedAt) : at;
  const stop = run ? Date.parse(run.endsAt) : at;
  const seconds = Math.floor((Math.min(at, stop) - start) / 1000);
  if (!run || seconds < 0) return { arrivals: 0, issued: 0, gate: 0, selecting: 0, holds: 0, paid: 0, expired: 0 };
  const arrivals = run.preset === "OPENING" ? run.targetWaiting : (seconds + 1) * run.arrivalsPerSecond;
  const passed = (delay: number) => Math.min(arrivals, Math.max(0, seconds - delay) * admissionRate);
  const issued = passed(2);
  const completed = passed(10);
  const expired = Math.floor(completed / 7);
  return {
    arrivals, issued, gate: at < stop ? issued - passed(4) : 0,
    selecting: at < stop ? passed(4) - passed(7) : 0,
    holds: at < stop ? passed(7) - completed : 0,
    paid: completed - expired, expired,
  };
}

export function queueMonitor(state: Readonly<HolidayState>): Schemas["AdminQueueMonitor"] {
  const now = Math.floor(Date.now() / queuePollMs) * queuePollMs;
  const counts = { WAITING: 0, ADMITTABLE: 0, ADMITTED: 0, EXPIRED: 0 };
  const events = new Set(state.tickets.map(({ eventId }) => eventId));
  const schedule = new Map([...events].flatMap((eventId) => [...scheduleQueue(state.tickets, eventId)]));
  const simulated = simulatedWaiting(state, now);
  const virtual = simulateStages(state.traffic, now);
  const stages = {
    seatSelection: { actual: 0, simulated: virtual.selecting },
    hold: { actual: 0, simulated: virtual.holds },
    paymentComplete: { actual: 0, simulated: virtual.paid },
  };
  const flows: Schemas["AdminQueueFlow"][] = [];
  function samples(stage: Schemas["AdminQueueFlow"]["stage"], total: number, limit: number) {
    const number = Math.min(limit, Math.ceil(total / 10));
    for (let index = 0; index < number; index++) flows.push({
      id: `simulated-${stage}-${index}`, actor: "SIMULATED", stage, count: Math.min(10, total - index * 10),
      progress: (index + 1) / number,
    });
  }
  samples("WAITING", simulated, 150);
  samples("ADMITTED", virtual.gate, 8);
  samples("SEAT_SELECTION", virtual.selecting, 10);
  samples("HOLD", virtual.holds, 12);
  samples("PAYMENT_COMPLETE", virtual.paid, 35);
  const recentExpiry = virtual.expired - simulateStages(state.traffic, now - 8_000).expired;
  samples("EXPIRED", recentExpiry, 5);

  const liveHolds = new Set(state.holds.filter(({ hold }) => Date.parse(hold.expiresAt) > now).map(({ admissionToken }) => admissionToken));
  const expiredAt = (row: QueueTicket) => row.admission ? admissionEndsAt(row.admission) : schedule.get(row.id)! + pendingMs;
  let actualIssued = 0;
  for (const ticket of state.tickets) {
    const slotAt = schedule.get(ticket.id)!;
    const status = phase(ticket, slotAt, now);
    counts[status]++;
    if (ticket.admission) actualIssued++;
    if (status === "EXPIRED" && now - expiredAt(ticket) > 10_000) continue;
    let stage: Schemas["AdminQueueFlow"]["stage"] = status === "ADMITTABLE" ? "PENDING" : status;
    if (status === "ADMITTED" && ticket.admission) {
      if (liveHolds.has(ticket.admission.token)) {
        stage = "HOLD";
        stages.hold.actual++;
      } else if (ticket.admission.seatSelectionAt !== undefined) {
        stage = "SEAT_SELECTION";
        stages.seatSelection.actual++;
      }
    }
    const progress = status === "WAITING" ? Math.max(0, (now - ticket.joinedAt) / (slotAt - ticket.joinedAt)) : 0.8;
    flows.push({ id: ticket.id, actor: "ACTUAL", stage, progress, count: 1 });
  }

  const trend: Schemas["AdminQueueTrend"][] = Array.from({ length: 8 }, (_, index) => {
    const at = now - (7 - index) * 30_000;
    const inBin = (time: number) => at - 30_000 < time && time <= at;
    const start = simulateStages(state.traffic, at - 30_000);
    const end = simulateStages(state.traffic, at);
    let issued = end.issued - start.issued;
    let expired = end.expired - start.expired;
    for (const ticket of state.tickets) {
      if (ticket.admission && inBin(Date.parse(ticket.admission.expiresAt) - admissionMs)) issued++;
      if (inBin(expiredAt(ticket))) expired++;
    }
    return { at: iso(at), issued, expired };
  });
  return {
    sampledAt: iso(now), pollAfterMs: queuePollMs, waiting: { actual: counts.WAITING, simulated }, activeAdmissions: counts.ADMITTED,
    pendingAdmissions: counts.ADMITTABLE, expiredAdmissions: counts.EXPIRED + state.priorTraffic.expiredAdmissions + virtual.expired,
    admissionsPerSecond: simulated ? admissionRate : counts.WAITING ? 0.5 : 0,
    remainingSeats: holidayTripStock(state, today()).reduce((total, trip) => total + trip.remaining, 0),
    totals: { admissionsIssued: actualIssued + state.priorTraffic.admissionsIssued + virtual.issued,
      simulatedArrivals: state.priorTraffic.simulatedArrivals + virtual.arrivals },
    stages, flows, trend,
  };
}
