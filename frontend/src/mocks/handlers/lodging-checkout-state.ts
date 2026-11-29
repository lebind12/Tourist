import { currentItem, itemKey, type CartState, type MockCheckout } from "./cart-state";
import { roomOffer } from "./lodging-state";
import type { Schemas } from "./mock-http";

type Selection = Schemas["LodgingSelection"];
type LodgingItem = Schemas["CartLodgingItem"];

export const lodgingOrderId = (id: string) => "lodging-" + id;

function publish(state: CartState, checkout: MockCheckout) {
  const { id, status, title, detail, selection, amount, paidAt } = checkout.reservation;
  if (status === "PAYMENT_PENDING") return;
  const { startsAt, endsAt, point } = roomOffer(selection);
  state.reservations[id] = {
    id, status: status === "CONFIRMING" ? "PAYMENT_CHECKING" : status, title, detail, selection,
    amount, paidAt, startsAt, endsAt, point, kind: "LODGING", party: selection.guests + "명",
  };
}

export function confirmCheckout(state: CartState, checkout: MockCheckout) {
  checkout.reservation.status = "CONFIRMED";
  checkout.reservation.paidAt = new Date().toISOString();
  delete checkout.reconcileAt;
  const id = checkout.cartItemId;
  const item = id ? state.items[id] : undefined;
  const { selection } = checkout.reservation;
  if (item?.kind === "LODGING" && item.selection.guests === selection.guests
    && itemKey(item) === itemKey({ kind: "LODGING", selection })) {
    delete state.items[item.id];
  }
  publish(state, checkout);
}

export function settleCheckout(state: CartState, checkout: MockCheckout) {
  const { reservation, reconcileAt } = checkout;
  if (reservation.status === "PAYMENT_PENDING" && Date.parse(reservation.holdExpiresAt) <= Date.now()) {
    reservation.status = "EXPIRED";
    publish(state, checkout);
  } else if (reservation.status === "CONFIRMING" && reconcileAt !== undefined && reconcileAt <= Date.now()) {
    confirmCheckout(state, checkout);
  }
  return checkout;
}

export function checkouts(state: CartState) {
  return Object.values(state.checkouts ?? {}).map((checkout) => settleCheckout(state, checkout));
}

export function findCheckout(state: CartState, id: string) {
  const rows = state.checkouts;
  return rows && Object.hasOwn(rows, id) ? settleCheckout(state, rows[id]) : undefined;
}

export function holdLodging(state: CartState, selection: Selection, item?: LodgingItem, duration = 600_000) {
  const key = itemKey({ kind: "LODGING", selection });
  const active = checkouts(state).find(({ reservation }) => (
    (reservation.status === "PAYMENT_PENDING" || reservation.status === "CONFIRMING")
    && itemKey({ kind: "LODGING", selection: reservation.selection }) === key
  ));
  if (active) {
    if (item) active.cartItemId = item.id;
    return active.reservation;
  }
  const { title, detail, price } = roomOffer(selection);
  const id = "R-" + crypto.randomUUID().slice(0, 8).toUpperCase();
  const reservation: Schemas["LodgingReservation"] = {
    id, status: "PAYMENT_PENDING", title, detail, selection, amount: item ? currentItem(item).currentPrice : price,
    guestName: null, paidAt: null, holdExpiresAt: new Date(Date.now() + duration).toISOString(),
  };
  (state.checkouts ??= {})[id] = { reservation, cartItemId: item?.id };
  return reservation;
}

export function checkPaymentLater(state: CartState, checkout: MockCheckout) {
  checkout.reservation.status = "CONFIRMING";
  checkout.reconcileAt = Date.now() + 7_000;
  publish(state, checkout);
}
