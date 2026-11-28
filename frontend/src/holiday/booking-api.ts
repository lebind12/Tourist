import { createAuthedClient } from "../common/auth/client";
import { authSession } from "../common/auth/session";
import type { Admission, Failure } from "./data";

export type BookingAccess = { eventId: string; admission: Admission; windowId: string };
export const bookingApi = createAuthedClient();
export function bookingHeaders({ admission, windowId }: BookingAccess) {
  return { "X-Holiday-Admission": admission.token, "X-Holiday-Window": windowId };
}

export function returnToEntry(code: string | undefined, fail: (failure: Failure) => void, requireSignIn: () => void) {
  if (code === "ADMISSION_EXPIRED" || code === "OTHER_WINDOW") {
    fail(code === "ADMISSION_EXPIRED" ? "expired" : "other-window");
    return true;
  }
  if (code === "INVALID_TOKEN") {
    authSession.clear();
    requireSignIn();
    return true;
  }
  return false;
}
