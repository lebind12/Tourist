import { http, HttpResponse, type HttpResponseResolver } from "msw";
import { cancelReservation, cancellationQuote, updateMemberCart, type CartState } from "./cart-state";
import { checkPaymentLater, confirmCheckout, findCheckout, holdLodging, lodgingOrderId } from "./lodging-checkout-state";
import { demoRoomSoldOut, lodgingAlternatives, lodgingSelection, roomOffer } from "./lodging-state";
import { isInteger, isString, mockMember, problem, requestObject, type Schemas } from "./mock-http";

const path = "*/api/lodging";
const reservations = path + "/reservations";

function memberOnly(run: (state: CartState, id: string, body: Record<string, unknown> | null, memberId: string) => Response): HttpResponseResolver {
  return async ({ request, params }) => {
    const member = await mockMember(request);
    if (!member) return problem(401, "INVALID_TOKEN");
    const body = request.body ? await requestObject(request) : null;
    return updateMemberCart(member.id, (state) => run(state, String(params.id ?? ""), body, member.id));
  };
}

export const lodgingCheckoutHandlers = [
  http.post(reservations, memberOnly((state, _, body) => {
    const selection = lodgingSelection(body);
    if (!selection || Date.parse(roomOffer(selection).startsAt) <= Date.now()) return problem(400, "INVALID_SELECTION");
    if (demoRoomSoldOut(selection)) return problem(409, "SOLD_OUT", undefined, { alternatives: lodgingAlternatives(selection) });
    return HttpResponse.json(holdLodging(state, selection), { status: 201 });
  })),
  http.get(reservations + "/:id", memberOnly((state, id) => {
    const checkout = findCheckout(state, id);
    return checkout ? HttpResponse.json(checkout.reservation) : problem(404, "RESERVATION_NOT_FOUND");
  })),
  http.post(reservations + "/:id/payment", memberOnly((state, id, body, memberId) => {
    const checkout = findCheckout(state, id);
    if (!checkout) return problem(404, "RESERVATION_NOT_FOUND");
    const { reservation } = checkout;
    if (reservation.status === "EXPIRED") return problem(410, "HOLD_EXPIRED");
    if (reservation.status !== "PAYMENT_PENDING") return problem(409, "PAYMENT_NOT_AVAILABLE");
    const guestName = typeof body?.guestName === "string" ? body.guestName.trim() : "";
    if (!body || Object.keys(body).length !== 1 || !guestName || [...guestName].length > 80 || /\p{Cc}/u.test(guestName)) {
      return problem(400, "INVALID_GUEST_NAME");
    }
    reservation.guestName = guestName;
    return HttpResponse.json({
      orderId: lodgingOrderId(id), amount: reservation.amount, orderName: reservation.title + " " + reservation.detail,
      customerKey: "tourist-" + memberId, demo: true,
    } satisfies Schemas["LodgingPayment"]);
  })),
  http.post(path + "/payments/confirm", memberOnly((state, _, body) => {
    if (!body || Object.keys(body).length !== 3 || typeof body.orderId !== "string" || !/^[a-zA-Z0-9_-]{6,64}$/.test(body.orderId)
      || !isString(body.paymentKey) || body.paymentKey.length > 200 || !isInteger(body.amount, 0)) {
      return problem(400, "AMOUNT_MISMATCH");
    }
    const prefix = lodgingOrderId("");
    const checkout = body.orderId.startsWith(prefix) ? findCheckout(state, body.orderId.slice(prefix.length)) : undefined;
    if (!checkout) return problem(404, "RESERVATION_NOT_FOUND");
    const { reservation } = checkout;
    if (reservation.amount !== body.amount) return problem(400, "AMOUNT_MISMATCH");
    if (reservation.status === "CONFIRMED") return HttpResponse.json(reservation);
    if (reservation.status === "EXPIRED") return problem(410, "HOLD_EXPIRED");
    if (reservation.status === "CANCELLED" || !reservation.guestName) return problem(409, "PAYMENT_NOT_AVAILABLE");
    if (reservation.status === "CONFIRMING" || body.paymentKey === "demo-unknown") {
      if (reservation.status === "PAYMENT_PENDING") checkPaymentLater(state, checkout);
      return problem(503, "PAYMENT_UNKNOWN", undefined, { reservationId: reservation.id });
    }
    if (body.paymentKey !== "demo-success") return problem(409, "PAYMENT_DECLINED");
    confirmCheckout(state, checkout);
    return HttpResponse.json(reservation);
  })),
  http.post(path + "/payments/webhook", async ({ request }) => {
    const body = await requestObject(request);
    const data = body?.data as Record<string, unknown> | null | undefined;
    if (body?.eventType !== "PAYMENT_STATUS_CHANGED" || !isString(body.createdAt) || !isString(data?.orderId)
      || !request.headers.get("tosspayments-webhook-signature") || !request.headers.get("tosspayments-webhook-transmission-time")
      || !isString(data?.paymentKey) || !isString(data?.status)) return problem(400, "INVALID_WEBHOOK");
    return HttpResponse.json({ received: true } satisfies Schemas["LodgingWebhookReceipt"]);
  }),
  http.get(reservations + "/:id/cancellation-quote", memberOnly((state, id) => {
    const checkout = findCheckout(state, id);
    if (!checkout) return problem(404, "RESERVATION_NOT_FOUND");
    return checkout.reservation.status === "CONFIRMED"
      ? HttpResponse.json(cancellationQuote(state.reservations[id])) : problem(409, "NOT_CANCELLABLE");
  })),
  http.post(reservations + "/:id/cancellation", memberOnly((state, id) => {
    const checkout = findCheckout(state, id);
    if (!checkout) return problem(404, "RESERVATION_NOT_FOUND");
    if (checkout.reservation.status !== "CONFIRMED") return problem(409, "NOT_CANCELLABLE");
    const { quote } = cancelReservation(state, state.reservations[id]);
    return HttpResponse.json({ reservation: checkout.reservation, quote } satisfies Schemas["LodgingCancellation"]);
  })),
];
