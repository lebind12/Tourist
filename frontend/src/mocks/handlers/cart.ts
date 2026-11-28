import { http, HttpResponse, type HttpResponseResolver } from "msw";
import {
  cancelReservation, cancellationQuote, cartDraft, currentItem, isPastReservation, itemKey, newItem, updateMemberCart, type CartState,
} from "./cart-state";
import { demoRoomSoldOut, lodgingAlternatives } from "./lodging-state";
import { checkouts, holdLodging } from "./lodging-checkout-state";
import { mockMember, noContent, problem, requestObject, type Schemas } from "./mock-http";
import { demoTrainSoldOut, transportAlternatives, tripOffer } from "./transport-state";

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

function bookingResult(state: CartState, item: Schemas["CartItem"], forceFailure: boolean): Schemas["CartStartResult"] {
  const scriptedFailure = item.kind === "LODGING" ? demoRoomSoldOut(item.selection) : demoTrainSoldOut(item.selection);
  const sitsWithinCapacity = item.kind === "LODGING" || tripOffer(item.selection).remaining >= item.selection.passengers;
  if (!forceFailure && sitsWithinCapacity && (!scriptedFailure || state.confirmedAlternatives.includes(itemKey(item)))) {
    return { itemId: item.id, outcome: "READY", message: "객실을 잡아 뒀어요." };
  }
  const message = "방금 마감됐어요";
  if (item.kind === "LODGING") {
    const alternatives = lodgingAlternatives(item.selection);
    for (const candidate of alternatives.items) {
      if (candidate.step === "OTHER_DATE") {
        const key = itemKey({ kind: item.kind, selection: candidate.selection });
        if (!state.confirmedAlternatives.includes(key)) state.confirmedAlternatives.push(key);
      }
    }
    return { outcome: "SOLD_OUT", kind: item.kind, message, alternatives };
  }

  const alternatives = transportAlternatives(item.selection);
  for (const candidate of alternatives.items) {
    if (candidate.step === "OTHER_DATE") {
        const key = itemKey({ kind: item.kind, selection: candidate.selection });
        if (!state.confirmedAlternatives.includes(key)) state.confirmedAlternatives.push(key);
      }
  }
  return { outcome: "SOLD_OUT", kind: item.kind, message, alternatives };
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
    const demo = new URL(request.url).searchParams.get("demo");
    const result = bookingResult(state, item, demo === "fail-next");
    if (result.outcome !== "READY") return HttpResponse.json(result);
    if (item.kind === "TRANSPORT") return problem(409, "TRANSPORT_NOT_READY");
    if (demo === "busy-once") {
      const busyStarts = state.busyStarts ??= [];
      if (!busyStarts.includes(item.id)) {
        busyStarts.push(item.id);
        return problem(429, "TOO_MANY_REQUESTS", undefined, { headers: { "Retry-After": "5" } });
      }
      state.busyStarts = busyStarts.filter((id) => id !== item.id);
    }
    const hold = holdLodging(state, item.selection, item, demo === "short-hold" ? 20_000 : undefined);
    return HttpResponse.json({ ...result, reservationId: hold.id, holdExpiresAt: hold.holdExpiresAt } satisfies Schemas["CartStartReady"]);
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
  http.get(path + "/notifications", memberOnly((_, state) => {
    const items = Object.values(state.notifications)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return HttpResponse.json({ items, unreadCount: items.filter((item) => !item.read).length } satisfies Schemas["CartNotifications"]);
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
