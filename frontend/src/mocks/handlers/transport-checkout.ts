import { http, HttpResponse, type HttpResponseResolver } from "msw";
import { readMemberCarts, updateMemberCart, type CartState } from "./cart-state";
import { holidayEventForTrip } from "./holiday-calendar";
import { isInteger, isString, mockMember, problem, requestObject, today, type Schemas } from "./mock-http";
import { stopsById, timetable, transportAlternatives, tripOffer } from "./transport-state";

type Booking = Schemas["TransportBooking"];
type Seat = Schemas["TransportSeatReference"];
type Item = Schemas["CartTransportItem"];
const prefix = "*/api/transport";
const orderId = (id: string) => "transport-" + id;
const seatKey = (seat: Seat) => `${seat.carNumber}:${seat.seatNumber}`;

export function startTransport(state: CartState, item: Item) {
  const checkouts = state.transportCheckouts ??= {};
  const active = Object.values(checkouts).find(({ booking }) => booking.cartItemId === item.id
    && JSON.stringify(booking.selection) === JSON.stringify(item.selection)
    && booking.status !== "EXPIRED" && booking.status !== "CANCELLED"
    && (booking.status !== "PAYMENT_PENDING" || Date.parse(booking.holdExpiresAt ?? "") > Date.now()));
  if (active) return active.booking;
  const offer = tripOffer(item.selection);
  const id = "T-" + crypto.randomUUID();
  const mode = item.selection.tripId.startsWith("bus-") ? "BUS" : "RAIL";
  const booking: Booking = { id, cartItemId: item.id, status: "SEAT_SELECTION", selection: item.selection,
    mode,
    title: offer.title, detail: offer.detail, routeId: offer.routeId, startsAt: offer.startsAt, endsAt: offer.endsAt,
    amount: offer.price, seats: [], paidAt: null, holdExpiresAt: null };
  checkouts[id] = { booking };
  return booking;
}

function seatClaims(carts: readonly CartState[], tripId: string, date: string) {
  const claims = new Map<string, "held" | "sold">();
  const now = Date.now();
  for (const cart of carts) {
    for (const { booking, reconcileAt } of Object.values(cart.transportCheckouts ?? {})) {
      if (booking.selection.tripId !== tripId || booking.selection.date !== date) continue;
      if (booking.status === "CONFIRMED" || (booking.status === "CONFIRMING" && (reconcileAt ?? Infinity) <= now)) {
        for (const seat of booking.seats) claims.set(seatKey(seat), "sold");
      } else if (booking.status === "CONFIRMING" || (booking.status === "PAYMENT_PENDING"
        && Date.parse(booking.holdExpiresAt ?? "") > now)) {
        for (const seat of booking.seats) claims.set(seatKey(seat), "held");
      }
    }
  }
  return claims;
}

function seatMap(tripId: string, claims: ReturnType<typeof seatClaims>): Schemas["TransportSeatMap"] | undefined {
  const schedule = timetable.find((row) => row.id === tripId);
  if (!schedule) return;
  const rail = stopsById.get(schedule.from)?.mode === "RAIL";
  const cars: Schemas["TransportSeatCar"][] = (rail ? ["standard", "first", "standard"] as const : ["standard"] as const)
    .map((seatClass, index) => {
      const columns = rail && seatClass === "standard" ? ["A", "B", "C", "D"] : ["A", "B", "C"];
      const rows = Array.from({ length: 7 }, (_, i) => ({
        number: i + 1, aisle_after: rail ? "B" : "A",
        seats: columns.map((column, j) => ({ number: (i + 1) + column, column, window: j === 0 || j === columns.length - 1 })),
      }));
      return { number: index + 1, class: seatClass, rows };
    });
  const states: Schemas["TransportSeatMap"]["states"] = cars.flatMap((car) => car.rows.flatMap((row) => row.seats.map((seat) => {
    const reference = { carNumber: car.number, seatNumber: seat.number };
    return { ...reference, status: claims.get(seatKey(reference)) ?? ("available" as const) };
  })));
  return { tripId, layout: { direction: "forward", cars }, states };
}

function finish(state: CartState, booking: Booking) {
  booking.status = "CONFIRMED";
  booking.paidAt = new Date().toISOString();
  if (booking.cartItemId) delete state.items[booking.cartItemId];
  state.reservations[booking.id] = {
    kind: "TRANSPORT", id: booking.id, status: "CONFIRMED", selection: booking.selection,
    title: booking.title, detail: booking.detail + " · " + booking.seats.map((seat) =>
      booking.mode === "BUS" ? seat.seatNumber : `${seat.carNumber}호차 ${seat.seatNumber}`).join(", "),
    routeId: booking.routeId, startsAt: booking.startsAt,
    endsAt: booking.endsAt, amount: booking.amount, paidAt: booking.paidAt, party: `${booking.selection.passengers}명`,
  };
}

function current(state: CartState, id: string) {
  const row = state.transportCheckouts && Object.hasOwn(state.transportCheckouts, id) ? state.transportCheckouts[id] : undefined;
  if (!row) return;
  const { booking } = row;
  if (booking.status === "PAYMENT_PENDING" && Date.parse(booking.holdExpiresAt ?? "") <= Date.now()) booking.status = "EXPIRED";
  if (booking.status === "CONFIRMING" && row.reconcileAt !== undefined && row.reconcileAt <= Date.now()) finish(state, booking);
  return row;
}

function memberOnly(run: (state: CartState, id: string, body: Record<string, unknown> | null, carts: readonly CartState[]) => Response): HttpResponseResolver {
  return async ({ request, params }) => {
    const member = await mockMember(request);
    if (!member) return problem(401, "INVALID_TOKEN");
    const body = request.body ? await requestObject(request) : null;
    return updateMemberCart(member.id, (state, carts) => run(state, String(params.id ?? ""), body, carts));
  };
}

export const transportCheckoutHandlers = [
  http.get(prefix + "/trips/:tripId/seats", ({ params, request }) => {
    const tripId = String(params.tripId);
    const date = new URL(request.url).searchParams.get("date") ?? today();
    const layout = readMemberCarts((carts) => seatMap(tripId, seatClaims(carts, tripId, date)));
    return layout ? HttpResponse.json(layout, { headers: { "Cache-Control": "no-store" } }) : problem(404, "TRIP_NOT_FOUND");
  }),
  http.get(prefix + "/reservations/:id", memberOnly((state, id) => {
    const row = current(state, id);
    return row ? HttpResponse.json(row.booking) : problem(404, "RESERVATION_NOT_FOUND");
  })),
  http.put(prefix + "/reservations/:id/seats", memberOnly((state, id, body, carts) => {
    const row = current(state, id);
    if (!row) return problem(404, "RESERVATION_NOT_FOUND");
    const { booking } = row;
    const { tripId, date, grade, passengers } = booking.selection;
    const holidayEventId = holidayEventForTrip(tripId, date);
    if (holidayEventId) return problem(409, "HOLIDAY_ONLY", undefined, { holidayEventId });
    if (!Array.isArray(body?.seats) || body.seats.length !== passengers) return problem(400, "INVALID_SEATS");
    const seats: Seat[] = [];
    for (const seat of body.seats as unknown[]) {
      if (!seat || typeof seat !== "object" || !("carNumber" in seat) || !("seatNumber" in seat)
        || !isInteger(seat.carNumber, 1, 32767) || !isString(seat.seatNumber)) return problem(400, "INVALID_SEATS");
      seats.push({ carNumber: seat.carNumber, seatNumber: seat.seatNumber });
    }
    if (new Set(seats.map(seatKey)).size !== passengers) return problem(400, "INVALID_SEATS");
    if (booking.status === "PAYMENT_PENDING" && booking.seats.map(seatKey).sort().join() === seats.map(seatKey).sort().join()) {
      return HttpResponse.json(booking);
    }
    if (booking.status === "EXPIRED") return problem(410, "HOLD_EXPIRED");
    if (booking.status !== "SEAT_SELECTION") return problem(409, "BOOKING_ACTIVE");
    const claims = seatClaims(carts, tripId, date);
    const room = seatMap(tripId, claims);
    const cars = room?.layout.cars.filter((car) => car.class.toUpperCase() === grade);
    if (!seats.every((seat) => !claims.has(seatKey(seat)) && cars?.some((car) => car.number === seat.carNumber
      && car.rows.some((line) => line.seats.some(({ number }) => number === seat.seatNumber))))) {
      return problem(409, "SOLD_OUT", undefined, { alternatives: transportAlternatives(booking.selection) });
    }
    booking.seats = seats;
    booking.holdExpiresAt = new Date(Math.min(Date.now() + 300_000, Date.parse(booking.startsAt))).toISOString();
    booking.status = "PAYMENT_PENDING";
    return HttpResponse.json(booking);
  })),
  http.post(prefix + "/reservations/:id/payment", memberOnly((state, id) => {
    const row = current(state, id);
    if (!row) return problem(404, "RESERVATION_NOT_FOUND");
    const { booking } = row;
    if (booking.status === "EXPIRED") return problem(410, "HOLD_EXPIRED");
    if (booking.status !== "PAYMENT_PENDING") return problem(409, "PAYMENT_NOT_AVAILABLE");
    return HttpResponse.json({ orderId: orderId(id), amount: booking.amount, orderName: booking.title,
      customerKey: state.paymentCustomerKey ??= crypto.randomUUID(), demo: true } satisfies Schemas["LodgingPayment"]);
  })),
  http.post(prefix + "/payments/confirm", memberOnly((state, _, body) => {
    const order = body?.orderId;
    const prefix = orderId("");
    if (typeof order !== "string" || !isString(body?.paymentKey) || !isInteger(body?.amount, 0)) {
      return problem(400, "INVALID_PAYMENT_REQUEST");
    }
    const row = order.startsWith(prefix) ? current(state, order.slice(prefix.length)) : undefined;
    if (!row) return problem(404, "RESERVATION_NOT_FOUND");
    const { booking } = row;
    if (body?.amount !== booking.amount) return problem(400, "AMOUNT_MISMATCH");
    if (booking.status === "CONFIRMED") return HttpResponse.json(booking);
    if (booking.status === "EXPIRED") return problem(410, "HOLD_EXPIRED");
    if (booking.status === "CONFIRMING") return problem(503, "PAYMENT_UNKNOWN", undefined, { reservationId: booking.id });
    if (booking.status !== "PAYMENT_PENDING") return problem(409, "PAYMENT_NOT_AVAILABLE");
    if (body?.paymentKey === "demo-unknown") {
      booking.status = "CONFIRMING";
      row.reconcileAt = Date.now() + 6_000;
      return problem(503, "PAYMENT_UNKNOWN", undefined, { reservationId: booking.id });
    }
    if (body?.paymentKey !== "demo-success") return problem(409, "PAYMENT_DECLINED");
    finish(state, booking);
    return HttpResponse.json(booking);
  })),
];
