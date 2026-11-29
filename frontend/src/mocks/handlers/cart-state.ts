import { atSeoul, daysBetween, isString, shiftDate, today, type Schemas } from "./mock-http";
import { lodgingSelection, roomOffer } from "./lodging-state";
import { sharedMockState } from "./shared-mock-state";
import { transportSelection, tripOffer } from "./transport-state";

type Draft = Schemas["CartDraft"];
type Item = Schemas["CartItem"];
type Reservation = Schemas["CartReservation"];
type Notification = Schemas["CartNotification"];

export type MockCheckout = {
  reservation: Schemas["LodgingReservation"];
  cartItemId?: string;
  reconcileAt?: number;
};

export type CartState = {
  items: Record<string, Item>;
  reservations: Record<string, Reservation>;
  notifications: Record<string, Notification>;
  confirmedAlternatives: string[];
  checkouts?: Record<string, MockCheckout>;
  busyStarts?: string[];
  paymentCustomerKey?: string;
  transportCheckouts?: Record<string, { booking: Schemas["TransportBooking"]; reconcileAt?: number }>;
};

const store = sharedMockState("cart", 1, () => ({ members: {} as Record<string, CartState> }));
const won = new Intl.NumberFormat("ko-KR");

function seedReservations(): Reservation[] {
  const date = today();
  function lodging(id: string, days: number, lodgingId: string, status: Reservation["status"]): Reservation {
    const checkIn = shiftDate(date, days);
    const checkOut = shiftDate(checkIn, 2);
    const selection = { lodgingId, roomId: "basic", checkIn, checkOut, guests: 2 };
    const offer = roomOffer(selection);
    return {
      id, kind: "LODGING", status, paidAt: status === "CONFIRMED" ? atSeoul(shiftDate(date, -14), "18:42") : null,
      amount: offer.price, party: "2명", selection, title: offer.title, detail: offer.detail,
      startsAt: offer.startsAt, endsAt: offer.endsAt, point: offer.point,
    };
  }
  function rail(id: string, days: number, kind: "TRANSPORT" | "HOLIDAY", status: Reservation["status"]): Reservation {
    const selection = { tripId: "ktx-101", date: shiftDate(date, days), grade: "STANDARD" as const, passengers: 2 };
    const { startsAt, endsAt, price, routeId } = tripOffer(selection);
    return {
      id, kind, status, startsAt, endsAt, routeId, selection, amount: price,
      title: kind === "HOLIDAY" ? "설 KTX 서울 → 부산" : "KTX 서울 → 부산",
      detail: "일반실 · 5호차 8A, 8B", party: "2매",
      paidAt: status === "PAYMENT_CHECKING" ? null : atSeoul(shiftDate(date, -14), "10:08"),
    };
  }
  return [
    rail("R-2291", 1, "HOLIDAY", "CONFIRMED"),
    rail("R-2287", 3, "TRANSPORT", "CONFIRMED"),
    lodging("R-2285", 3, "coast", "CONFIRMED"),
    rail("R-2293", 4, "TRANSPORT", "PAYMENT_CHECKING"),
    lodging("R-2294", 5, "village-roof", "EXPIRED"),
    lodging("R-2234", -7, "coast", "CONFIRMED"),
    lodging("R-2233", -7, "village-roof", "CONFIRMED"),
    rail("R-2230", -7, "TRANSPORT", "CONFIRMED"),
    rail("R-2195", -11, "TRANSPORT", "CANCELLED"),
  ];
}

function seedNotices(): Notification[] {
  const date = today();
  return [
    { id: "notice-expired", kind: "EXPIRED", reservationId: "R-2294", title: "객실 예약 시간이 지났어요",
      body: "결제 시간이 지나 감천 지붕빛 스테이 예약이 풀렸어요.", createdAt: atSeoul(shiftDate(date, -1), "11:42"), read: false },
    { id: "notice-payment", kind: "PAYMENT", reservationId: "R-2287", title: "예약이 확정됐어요",
      body: "결제가 확인돼 KTX 서울 → 부산 예약이 확정됐어요.", createdAt: atSeoul(shiftDate(date, -2), "10:15"), read: false },
    { id: "notice-holiday", kind: "HOLIDAY", title: "설 특별 예매가 열렸어요",
      body: "설 승차권 특별 예매 오픈", createdAt: atSeoul(shiftDate(date, -16), "10:00"), read: false },
  ];
}

function seedCart(): CartState {
  return {
    items: {},
    reservations: Object.fromEntries(seedReservations().map((row) => [row.id, row])),
    notifications: Object.fromEntries(seedNotices().map((row) => [row.id, row])),
    confirmedAlternatives: [],
  };
}

export function cartState(memberId: string): CartState {
  return store.read(({ members }) => members[memberId] ?? seedCart());
}

export function readMemberCarts<R>(read: (carts: readonly CartState[]) => R) {
  return store.read(({ members }) => read(Object.values(members)));
}

export function updateMemberCart<R>(memberId: string, operation: (state: CartState, carts: readonly CartState[]) => R) {
  return store.update(({ members }) => operation(members[memberId] ??= seedCart(), Object.values(members)));
}

export const resetCartMock = store.reset;

export function cartDraft(body: Record<string, unknown> | null): Draft | null {
  if (!body || Object.keys(body).length !== 2 || typeof body.selection !== "object"
    || body.selection === null || Array.isArray(body.selection)) return null;
  const fields = body.selection as Record<string, unknown>;
  if (body.kind === "LODGING") {
    const selection = lodgingSelection(fields);
    return selection && { kind: body.kind, selection };
  }
  if (body.kind === "TRANSPORT") {
    const selection = transportSelection(fields);
    return selection && { kind: body.kind, selection };
  }
  return null;
}

export function itemKey(draft: Draft) {
  if (draft.kind === "LODGING") {
    const { lodgingId, roomId, checkIn, checkOut } = draft.selection;
    return [draft.kind, lodgingId, roomId, checkIn, checkOut].join(":");
  }
  const { tripId, date, grade } = draft.selection;
  return [draft.kind, tripId, date, grade].join(":");
}

export function newItem(draft: Draft, id: string = crypto.randomUUID()): Item {
  function fields({ title, detail, startsAt, price }: ReturnType<typeof roomOffer> | ReturnType<typeof tripOffer>) {
    return { id, title, detail, useAt: startsAt, addedPrice: price, currentPrice: price, past: Date.parse(startsAt) <= Date.now() };
  }
  if (draft.kind === "LODGING") {
    const offer = roomOffer(draft.selection);
    return { ...draft, ...fields(offer), point: offer.point };
  }
  const offer = tripOffer(draft.selection);
  return { ...draft, ...fields(offer), routeId: offer.routeId };
}

export function currentItem(item: Item): Item {
  const { useAt, addedPrice } = item;
  const priceDelta = item.kind === "LODGING" && item.selection.lodgingId === "coast" && item.selection.roomId === "basic"
    ? daysBetween(item.selection.checkIn, item.selection.checkOut) * 6000 : 0;
  return { ...item, currentPrice: addedPrice + priceDelta, past: Date.parse(useAt) <= Date.now() };
}

export function isPastReservation(reservation: Reservation) {
  return reservation.status === "CANCELLED" || Date.parse(reservation.startsAt) <= Date.now();
}

export function canReview(memberId: string, lodgingId: string, reservationId: unknown) {
  if (!isString(reservationId)) return false;
  const reservation = cartState(memberId).reservations[reservationId];
  return reservation?.kind === "LODGING" && reservation.status === "CONFIRMED"
    && reservation.selection.lodgingId === lodgingId && Date.parse(reservation.endsAt) <= Date.now();
}

const policies = {
  LODGING: {
    article: "규정 2.3 숙소 예약 취소",
    rules: [
      { when: "체크인 7일 전까지", terms: "100% 환불" },
      { when: "체크인 3~6일 전", terms: "70% 환불" },
      { when: "체크인 1~2일 전", terms: "50% 환불" },
      { when: "체크인 당일", terms: "환불 없음" },
    ],
  },
  TRANSPORT: {
    article: "규정 3.1 일반 교통편 취소",
    rules: [
      { when: "출발 1일 전까지", terms: "수수료 없음" },
      { when: "당일 출발 전", terms: "수수료 5%" },
      { when: "출발 후", terms: "수수료 15%" },
    ],
  },
  HOLIDAY: {
    article: "규정 4.2 명절 승차권 취소",
    rules: [
      { when: "출발 2일 전 23:59까지", terms: "수수료 없음" },
      { when: "출발 1일 전부터 출발 전까지", terms: "수수료 10%" },
      { when: "출발 당일 출발 이후", terms: "수수료 20%" },
    ],
  },
} satisfies Record<Reservation["kind"], Schemas["CartCancellationPolicy"]>;

function feeRate(reservation: Reservation) {
  const days = daysBetween(today(), reservation.startsAt.slice(0, 10));
  const departed = Date.parse(reservation.startsAt) <= Date.now();
  if (reservation.kind === "LODGING") {
    if (days >= 7) return 0;
    if (days >= 3) return 30;
    return days >= 1 ? 50 : 100;
  }
  if (reservation.kind === "HOLIDAY") return days >= 2 ? 0 : departed ? 20 : 10;
  return days >= 1 ? 0 : departed ? 15 : 5;
}

export function cancellationQuote(reservation: Reservation): Schemas["CartCancellationQuote"] {
  const rate = feeRate(reservation);
  const refundAmount = reservation.kind === "LODGING"
    ? Math.floor(reservation.amount * (100 - rate) / 100_000) * 1_000
    : reservation.amount - Math.round(reservation.amount * rate / 100);
  const feeAmount = reservation.amount - refundAmount;
  return { reservationId: reservation.id, originalAmount: reservation.amount, feeRate: rate, feeAmount,
    refundAmount, policy: policies[reservation.kind] };
}

export function cancelReservation(state: CartState, original: Reservation): Schemas["CartCancellation"] {
  const quote = cancellationQuote(original);
  const reservation = { ...original, status: "CANCELLED" } as const;
  state.reservations[reservation.id] = reservation;
  const checkout = state.checkouts?.[reservation.id];
  if (checkout) checkout.reservation.status = "CANCELLED";
  const transport = state.transportCheckouts?.[reservation.id];
  if (transport) transport.booking.status = "CANCELLED";
  const id = crypto.randomUUID();
  state.notifications[id] = {
    id, kind: "CANCELLED", title: "예약이 취소됐어요", body: "환불 금액은 ₩" + won.format(quote.refundAmount) + "이에요.",
    createdAt: new Date().toISOString(), read: false, reservationId: reservation.id,
  };
  return { reservation, quote };
}
