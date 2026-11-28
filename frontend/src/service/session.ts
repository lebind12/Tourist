import { useSyncExternalStore } from "react";
import { authSession } from "../common/auth/session";

export function useMember() {
  return useSyncExternalStore(authSession.subscribe, authSession.getMember);
}

export function useSessionStatus() {
  return useSyncExternalStore(authSession.subscribe, authSession.getRestoreStatus);
}
