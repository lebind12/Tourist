const prefix = "tourist-holiday-payment";

export type FinalPayment = "confirmed" | "failed" | "expired";

type Order = { eventId: string; holdId: string; amount: number; memberId: string };

type PreparedCheckout = Order & {
  tripId: string;
  windowId: string;
  admission: string;
};

type PendingCheckout = Omit<PreparedCheckout, "memberId"> & {
  memberId: string | null;
  phase: "prepared" | "submitted";
};

export type Checkout = PendingCheckout | (Order & { phase: "settled"; result: FinalPayment });

const key = (eventId: string, holdId: string) => `${prefix}:${encodeURIComponent(eventId)}:${holdId}`;

export function storeCheckout(checkout: Checkout) {
  sessionStorage.setItem(key(checkout.eventId, checkout.holdId), JSON.stringify(checkout));
}

export function saveCheckout(checkout: PreparedCheckout) {
  storeCheckout({ ...checkout, phase: "prepared" });
}

export function clearCheckout(eventId: string, holdId: string) {
  sessionStorage.removeItem(key(eventId, holdId));
}

export function readCheckout(eventId: string, holdId: string): Checkout | undefined {
  try {
    const current = sessionStorage.getItem(key(eventId, holdId));
    const value: unknown = JSON.parse(current ?? sessionStorage.getItem(prefix) ?? "null");
    if (typeof value !== "object" || value === null || !("eventId" in value) || value.eventId !== eventId
      || !("holdId" in value) || value.holdId !== holdId
      || !("amount" in value) || typeof value.amount !== "number" || !Number.isSafeInteger(value.amount)) return;
    const memberId = "memberId" in value && typeof value.memberId === "string" ? value.memberId : null;
    const order = { eventId, holdId, amount: value.amount };
    const phase = "phase" in value ? value.phase : "prepared";
    if (phase === "settled" && memberId && "result" in value
      && (value.result === "confirmed" || value.result === "failed" || value.result === "expired")) {
      return { ...order, memberId, phase, result: value.result };
    }
    if ((phase === "prepared" || phase === "submitted")
      && "tripId" in value && typeof value.tripId === "string"
      && "windowId" in value && typeof value.windowId === "string"
      && "admission" in value && typeof value.admission === "string") {
      return { ...order, memberId, phase, tripId: value.tripId, windowId: value.windowId, admission: value.admission };
    }
  } catch {
    return undefined;
  }
}
