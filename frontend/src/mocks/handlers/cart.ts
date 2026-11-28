import { http, HttpResponse, type HttpResponseResolver } from "msw";
import {
  cancelReservation, cancellationQuote, cartDraft, cartState, currentItem, isPastReservation, itemKey, newItem,
} from "./cart-state";
import { demoRoomSoldOut, lodgingAlternatives } from "./lodging-state";
import { mockMember, noContent, problem, requestObject, type Schemas } from "./mock-http";
import { demoTrainSoldOut, transportAlternatives, tripOffer } from "./transport-state";

export { resetCartMock } from "./cart-state";

const path = "*/api/cart";
type CartState = ReturnType<typeof cartState>;
type Context = Parameters<HttpResponseResolver>[0];

function memberOnly(run: (context: Context, state: CartState) => Response | Promise<Response>): HttpResponseResolver {
  return async (context) => {
    const member = await mockMember(context.request);
    return member ? run(context, cartState(member.id)) : problem(401, "INVALID_TOKEN");
  };
}

function uniqueItem(state: CartState, draft: Schemas["CartDraft"], itemId?: string) {
  const key = itemKey(draft);
  return ![...state.items.values()].some((item) => item.id !== itemId && itemKey(item) === key);
}

function bookingResult(state: CartState, item: Schemas["CartItem"], forceFailure: boolean): Schemas["CartStartResult"] {
  const scriptedFailure = item.kind === "LODGING" ? demoRoomSoldOut(item.selection) : demoTrainSoldOut(item.selection);
  const sitsWithinCapacity = item.kind === "LODGING" || tripOffer(item.selection).remaining >= item.selection.passengers;
  if (!forceFailure && sitsWithinCapacity && (!scriptedFailure || state.confirmedAlternatives.has(itemKey(item)))) {
    return { itemId: item.id, outcome: "READY", message: "객실 확정·좌석 선택과 결제는 T05에서 연결돼요." };
  }
  const message = "방금 마감됐어요";
  if (item.kind === "LODGING") {
    const alternatives = lodgingAlternatives(item.selection);
    for (const candidate of alternatives.items) {
      if (candidate.step === "OTHER_DATE") state.confirmedAlternatives.add(itemKey({ kind: item.kind, selection: candidate.selection }));
    }
    return { outcome: "SOLD_OUT", kind: item.kind, message, alternatives };
  }

  const alternatives = transportAlternatives(item.selection);
  for (const candidate of alternatives.items) {
    if (candidate.step === "OTHER_DATE") state.confirmedAlternatives.add(itemKey({ kind: item.kind, selection: candidate.selection }));
  }
  return { outcome: "SOLD_OUT", kind: item.kind, message, alternatives };
}

export const cartHandlers = [
  http.get(path + "/items", memberOnly((_, state) => {
    const items = [...state.items.values()].map(currentItem).sort((a, b) => a.useAt.localeCompare(b.useAt));
    return HttpResponse.json({ items, demoCanFailNext: true } satisfies Schemas["CartItems"]);
  })),
  http.post(path + "/items", memberOnly(async ({ request }, state) => {
    const draft = cartDraft(await requestObject(request));
    if (!draft) return problem(400, "INVALID_ITEM");
    if (!uniqueItem(state, draft)) return problem(409, "DUPLICATE_ITEM");
    const item = newItem(draft);
    state.items.set(item.id, item);
    return HttpResponse.json(item, { status: 201 });
  })),
  http.put(path + "/items/:itemId", memberOnly(async ({ params, request }, state) => {
    const id = String(params.itemId);
    const draft = cartDraft(await requestObject(request));
    if (!state.items.has(id)) return problem(404, "ITEM_NOT_FOUND");
    if (!draft) return problem(400, "INVALID_ITEM");
    if (!uniqueItem(state, draft, id)) return problem(409, "DUPLICATE_ITEM");
    const item = newItem(draft, id);
    state.items.set(id, item);
    return HttpResponse.json(item);
  })),
  http.delete(path + "/items/:itemId", memberOnly(({ params }, state) =>
    state.items.delete(String(params.itemId)) ? noContent() : problem(404, "ITEM_NOT_FOUND"),
  )),
  http.post(path + "/items/:itemId/start", memberOnly(({ params, request }, state) => {
    const item = state.items.get(String(params.itemId));
    if (!item) return problem(404, "ITEM_NOT_FOUND");
    if (currentItem(item).past) return problem(409, "ITEM_IN_PAST");
    const forced = new URL(request.url).searchParams.get("demo") === "fail-next";
    return HttpResponse.json(bookingResult(state, item, forced));
  })),
  http.get(path + "/reservations", memberOnly(({ request }, state) => {
    const period = new URL(request.url).searchParams.get("period");
    if (period !== "UPCOMING" && period !== "PAST") return problem(400, "INVALID_PERIOD");
    const items = [...state.reservations.values()]
      .filter((item) => isPastReservation(item) === (period === "PAST"))
      .sort((a, b) => period === "UPCOMING" ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt));
    return HttpResponse.json({ items } satisfies Schemas["CartReservations"]);
  })),
  http.get(path + "/reservations/:reservationId", memberOnly(({ params }, state) => {
    const reservation = state.reservations.get(String(params.reservationId));
    return reservation ? HttpResponse.json(reservation) : problem(404, "RESERVATION_NOT_FOUND");
  })),
  http.get(path + "/reservations/:reservationId/cancellation-quote", memberOnly(({ params }, state) => {
    const reservation = state.reservations.get(String(params.reservationId));
    if (!reservation) return problem(404, "RESERVATION_NOT_FOUND");
    return reservation.status === "CONFIRMED" ? HttpResponse.json(cancellationQuote(reservation)) : problem(409, "NOT_CANCELLABLE");
  })),
  http.post(path + "/reservations/:reservationId/cancellation", memberOnly(({ params }, state) => {
    const reservation = state.reservations.get(String(params.reservationId));
    if (!reservation) return problem(404, "RESERVATION_NOT_FOUND");
    return reservation.status === "CONFIRMED" ? HttpResponse.json(cancelReservation(state, reservation)) : problem(409, "NOT_CANCELLABLE");
  })),
  http.get(path + "/notifications", memberOnly((_, state) => {
    const items = [...state.notifications.values()]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return HttpResponse.json({ items, unreadCount: items.filter((item) => !item.read).length } satisfies Schemas["CartNotifications"]);
  })),
  http.put(path + "/notifications/read", memberOnly((_, state) => {
    for (const item of state.notifications.values()) item.read = true;
    return noContent();
  })),
  http.put(path + "/notifications/:notificationId/read", memberOnly(({ params }, state) => {
    const item = state.notifications.get(String(params.notificationId));
    if (!item) return problem(404, "NOTIFICATION_NOT_FOUND");
    item.read = true;
    return noContent();
  })),
];
