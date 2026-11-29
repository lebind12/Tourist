const key = "tourist-holiday-payment";

export type HolidayCheckout = {
  eventId: string;
  tripId: string;
  holdId: string;
  windowId: string;
  admission: string;
  amount: number;
};

export function saveCheckout(checkout: HolidayCheckout) {
  sessionStorage.setItem(key, JSON.stringify(checkout));
}

export function clearCheckout() {
  sessionStorage.removeItem(key);
}

export function readCheckout(eventId: string): HolidayCheckout | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value !== "object" || value === null || !("eventId" in value) || value.eventId !== eventId
      || !("tripId" in value) || typeof value.tripId !== "string"
      || !("holdId" in value) || typeof value.holdId !== "string"
      || !("windowId" in value) || typeof value.windowId !== "string"
      || !("admission" in value) || typeof value.admission !== "string"
      || !("amount" in value) || typeof value.amount !== "number" || !Number.isSafeInteger(value.amount)) return;
    return { eventId, tripId: value.tripId, holdId: value.holdId, windowId: value.windowId,
      admission: value.admission, amount: value.amount };
  } catch {
    return undefined;
  }
}
