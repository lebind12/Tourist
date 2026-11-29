const prefix = "tourist-holiday-payment";

export type FinalPayment = "confirmed" | "failed" | "expired";

type Order = { eventId: string; holdId: string; amount: number; memberId: string };

type PreparedCheckout = Order & {
  tripId: string;
  windowId: string;
  admission: string;
  previousKey?: string;
};

type CheckoutDetails = Omit<PreparedCheckout, "memberId">;
type PendingCheckout = CheckoutDetails & (
  | { memberId: string | null; phase: "prepared" }
  | { memberId: string; phase: "submitted"; paymentKey: string; submissionVersion: 1 }
  | { memberId: string | null; phase: "checking"; paymentKey?: string; closed?: true }
);

export type RetryCheckout = PreparedCheckout & (
  | { phase: "declined"; paymentKey: string }
  | { phase: "retryable"; paymentKey?: string }
);

export type Checkout = PendingCheckout | RetryCheckout | (Order & { phase: "settled"; result: FinalPayment });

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
    if ("tripId" in value && typeof value.tripId === "string"
      && "windowId" in value && typeof value.windowId === "string"
      && "admission" in value && typeof value.admission === "string") {
      const previousKey = "previousKey" in value && typeof value.previousKey === "string" ? value.previousKey : undefined;
      const details = { ...order, tripId: value.tripId, windowId: value.windowId, admission: value.admission, previousKey };
      if (phase === "prepared") return { ...details, memberId, phase };
      const paymentKey = "paymentKey" in value && typeof value.paymentKey === "string" ? value.paymentKey : undefined;
      if (phase === "submitted" && memberId && paymentKey
        && "submissionVersion" in value && value.submissionVersion === 1) {
        return { ...details, memberId, phase, paymentKey, submissionVersion: 1 };
      }
      if (phase === "declined" && memberId && paymentKey) return { ...details, memberId, phase, paymentKey };
      if (phase === "retryable" && memberId) return { ...details, memberId, phase, paymentKey };
      if (phase === "checking" || phase === "submitted") return { ...details, memberId, phase: "checking", paymentKey, closed: "closed" in value && value.closed === true ? true : undefined };
    }
  } catch {
    return undefined;
  }
}
