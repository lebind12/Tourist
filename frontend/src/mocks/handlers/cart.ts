import { http, HttpResponse, type HttpResponseResolver } from "msw";
import {
  cancelReservation, cancellationQuote, cartDraft, currentItem, isPastReservation, itemKey, newItem, updateMemberCart, type CartState,
} from "./cart-state";
import { demoRoomSoldOut, lodgingAlternatives } from "./lodging-state";
import { checkouts, holdLodging } from "./lodging-checkout-state";
import { mockMember, noContent, problem, requestObject, type Schemas } from "./mock-http";
import { demoTrainSoldOut, transportAlternatives, tripOffer } from "./transport-state";
import { holidayEventForTrip } from "./holiday-calendar";
import { startTransport } from "./transport-checkout";

export { resetCartMock } from "./cart-state";

const path = "*/api/cart";
type Context = Parameters<HttpResponseResolver>[0];

function memberOnly(run: (context: Context, state: CartState, body: Record<string, unknown> | null) => Response): HttpResponseResolver {
  return async (context) => {
    const member = await mockMember(context.request);
    if (!member) return problem(401, "INVALID_TOKEN");
    const body = context.request.body ? await requestObject(context.request) : null;
    return updateMemberCart(member.id, (state) => {
      checkouts(state);
      return run(context, state, body);
    });
  };
}

function own<T>(rows: Record<string, T>, id: string) {
  return Object.hasOwn(rows, id) ? rows[id] : undefined;
}

function uniqueItem(state: CartState, draft: Schemas["CartDraft"], itemId?: string) {
  const key = itemKey(draft);
  return !Object.values(state.items).some((item) => item.id !== itemId && itemKey(item) === key);
}

function soldOut(state: CartState, item: Schemas["CartItem"], forced: boolean) {
  if (item.kind === "LODGING") {
    if (!forced && (!demoRoomSoldOut(item.selection) || state.confirmedAlternatives.includes(itemKey(item)))) return;
    const alternatives = lodgingAlternatives(item.selection);
    markAlternateDate(state, alternatives.items.map(({ step, selection }) => ({ step, draft: { kind: "LODGING", selection } })));
    return alternatives;
  }
  if (!forced && tripOffer(item.selection).remaining >= item.selection.passengers
    && (!demoTrainSoldOut(item.selection) || state.confirmedAlternatives.includes(itemKey(item)))) return;
  const alternatives = transportAlternatives(item.selection);
  markAlternateDate(state, alternatives.items.map(({ step, selection }) => ({ step, draft: { kind: "TRANSPORT", selection } })));
  return alternatives;
}

function markAlternateDate(state: CartState, candidates: { step: string; draft: Schemas["CartDraft"] }[]) {
  for (const { step, draft } of candidates) {
    if (step !== "OTHER_DATE") continue;
    const key = itemKey(draft);
    if (!state.confirmedAlternatives.includes(key)) state.confirmedAlternatives.push(key);
  }
}

export const cartHandlers = [
  http.get(path + "/items", memberOnly((_, state) => {
    const items = Object.values(state.items).map(currentItem).sort((a, b) => a.useAt.localeCompare(b.useAt));
    return HttpResponse.json({ items, demoCanFailNext: true, demoCheckout: true } satisfies Schemas["CartItems"]);
  })),
  http.post(path + "/items", memberOnly((_, state, body) => {
    const draft = cartDraft(body);
    if (!draft) return problem(400, "INVALID_ITEM");
    if (!uniqueItem(state, draft)) return problem(409, "DUPLICATE_ITEM");
    const item = newItem(draft);
    state.items[item.id] = item;
    return HttpResponse.json(item, { status: 201 });
  })),
  http.put(path + "/items/:itemId", memberOnly(({ params }, state, body) => {
    const id = String(params.itemId);
    const draft = cartDraft(body);
    if (!Object.hasOwn(state.items, id)) return problem(404, "ITEM_NOT_FOUND");
    if (currentItem(state.items[id]).past) return problem(409, "ITEM_IN_PAST");
    if (Object.values(state.checkouts ?? {}).some(({ cartItemId, reservation }) => cartItemId === id
      && (reservation.status === "CONFIRMING" || reservation.status === "PAYMENT_PENDING"))) {
      return problem(409, "BOOKING_IN_PROGRESS");
    }
    if (Object.values(state.transportCheckouts ?? {}).some(({ booking }) => booking.cartItemId === id
      && (booking.status === "CONFIRMING" || (booking.status === "PAYMENT_PENDING"
        && Date.parse(booking.holdExpiresAt ?? "") > Date.now())))) {
      return problem(409, "BOOKING_IN_PROGRESS");
    }
    if (!draft) return problem(400, "INVALID_ITEM");
    if (!uniqueItem(state, draft, id)) return problem(409, "DUPLICATE_ITEM");
    const item = newItem(draft, id);
    state.items[id] = item;
    return HttpResponse.json(item);
  })),
  http.delete(path + "/items/:itemId", memberOnly(({ params }, state) => {
    const id = String(params.itemId);
    if (!Object.hasOwn(state.items, id)) return problem(404, "ITEM_NOT_FOUND");
    delete state.items[id];
    return noContent();
  })),
  http.post(path + "/items/:itemId/start", memberOnly(({ params, request }, state) => {
    const item = own(state.items, String(params.itemId));
    if (!item) return problem(404, "ITEM_NOT_FOUND");
    if (currentItem(item).past) return problem(409, "ITEM_IN_PAST");
    const holidayEventId = item.kind === "TRANSPORT" && holidayEventForTrip(item.selection.tripId, item.selection.date);
    if (holidayEventId) return problem(409, "HOLIDAY_ONLY", undefined, { holidayEventId });
    const demo = new URL(request.url).searchParams.get("demo");
    const alternatives = soldOut(state, item, demo === "fail-next");
    if (alternatives) return problem(409, "SOLD_OUT", undefined, { alternatives });
    if (item.kind === "TRANSPORT") {
      const booking = startTransport(state, item);
      return HttpResponse.json({ reservationId: booking.id, holdExpiresAt: booking.holdExpiresAt ?? undefined } satisfies Schemas["CartStartReady"]);
    }
    if (demo === "busy-once") {
      const busyStarts = state.busyStarts ??= [];
      if (!busyStarts.includes(item.id)) {
        busyStarts.push(item.id);
        return problem(429, "TOO_MANY_REQUESTS", undefined, { headers: { "Retry-After": "5" } });
      }
      state.busyStarts = busyStarts.filter((id) => id !== item.id);
    }
    const hold = holdLodging(state, item.selection, item, demo === "short-hold" ? 20_000 : undefined);
    return HttpResponse.json({ reservationId: hold.id, holdExpiresAt: hold.holdExpiresAt } satisfies Schemas["CartStartReady"]);
  })),
  http.get(path + "/reservations", memberOnly(({ request }, state) => {
    const period = new URL(request.url).searchParams.get("period");
    if (period !== "UPCOMING" && period !== "PAST") return problem(400, "INVALID_PERIOD");
    const items = Object.values(state.reservations)
      .filter((item) => isPastReservation(item) === (period === "PAST"))
      .sort((a, b) => period === "UPCOMING" ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt));
    return HttpResponse.json({ items } satisfies Schemas["CartReservations"]);
  })),
  http.get(path + "/reservations/:reservationId", memberOnly(({ params }, state) => {
    const reservation = own(state.reservations, String(params.reservationId));
    return reservation ? HttpResponse.json(reservation) : problem(404, "RESERVATION_NOT_FOUND");
  })),
  http.get(path + "/reservations/:reservationId/cancellation-quote", memberOnly(({ params }, state) => {
    const reservation = own(state.reservations, String(params.reservationId));
    if (!reservation) return problem(404, "RESERVATION_NOT_FOUND");
    return reservation.status === "CONFIRMED" ? HttpResponse.json(cancellationQuote(reservation)) : problem(409, "NOT_CANCELLABLE");
  })),
  http.post(path + "/reservations/:reservationId/cancellation", memberOnly(({ params }, state) => {
    const reservation = own(state.reservations, String(params.reservationId));
    if (!reservation) return problem(404, "RESERVATION_NOT_FOUND");
    return reservation.status === "CONFIRMED" ? HttpResponse.json(cancelReservation(state, reservation)) : problem(409, "NOT_CANCELLABLE");
  })),
];

export const notificationHandlers = [
  http.get(path + "/notifications", memberOnly((_, state) => {
    const items = Object.values(state.notifications)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return HttpResponse.json({ items: items.slice(0, 50),
      unreadCount: items.filter((item) => !item.read).length } satisfies Schemas["CartNotifications"]);
  })),
  http.put(path + "/notifications/read", memberOnly((_, state) => {
    for (const item of Object.values(state.notifications)) item.read = true;
    return noContent();
  })),
  http.put(path + "/notifications/:notificationId/read", memberOnly(({ params }, state) => {
    const item = own(state.notifications, String(params.notificationId));
    if (!item) return problem(404, "NOTIFICATION_NOT_FOUND");
    item.read = true;
    return noContent();
  })),
];
