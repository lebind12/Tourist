import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";

type MemberAuthSession = components["schemas"]["MemberAuthSession"];
type MemberProfile = components["schemas"]["MemberProfile"];
type SessionMessage = { kind: "session"; session: MemberAuthSession } | { kind: "clear" };
type RefreshFailure = { status: "signed-out" } | { status: "unreachable" };
type RefreshResult = { status: "signed-in"; session: MemberAuthSession } | RefreshFailure;
type RestoreResult = { status: "signed-in"; member: MemberProfile } | RefreshFailure;
type RestoreStatus = "restoring" | RestoreResult["status"];

const api = createApiClient();
const listeners = new Set<() => void>();
const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("tourist-auth")
  : null;
let current: MemberAuthSession | null = null;
let revision = 0;
let restoreStatus: RestoreStatus = "restoring";
let refreshFlight: Promise<RefreshResult> | null = null;
let logoutFlight: Promise<void> | null = null;

function updateSession(session: MemberAuthSession | null) {
  current = session;
  revision += 1;
  updateRestoreStatus(session ? "signed-in" : "signed-out");
}

function updateRestoreStatus(status: RestoreStatus) {
  restoreStatus = status;
  for (const listener of listeners) listener();
}

function share(message: SessionMessage) {
  channel?.postMessage(message);
}

channel?.addEventListener("message", ({ data }: MessageEvent<SessionMessage>) => {
  if (data?.kind === "clear") updateSession(null);
  if (data?.kind === "session" && !logoutFlight) updateSession(data.session);
});

async function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
  return typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("tourist-auth", operation)
    : operation();
}

function currentResult(): RefreshResult {
  return current ? { status: "signed-in", session: current } : { status: "signed-out" };
}

function refreshResult(): Promise<RefreshResult> {
  if (logoutFlight) return logoutFlight.then(currentResult, () => ({ status: "unreachable" }));
  if (refreshFlight) return refreshFlight;

  const startedAt = revision;
  refreshFlight = withSessionLock<RefreshResult>(async () => {
    if (startedAt !== revision) return currentResult();
    const { data, response } = await api.POST("/member/auth/refresh");
    if (startedAt !== revision) return currentResult();
    if (data) {
      updateSession(data);
      share({ kind: "session", session: data });
      return { status: "signed-in", session: data };
    }
    if (response.status === 401) {
      updateSession(null);
      share({ kind: "clear" });
      return { status: "signed-out" };
    }
    // A non-401 failure such as 429 leaves session validity unknown.
    return { status: "unreachable" };
  }).catch((): RefreshResult => {
    if (startedAt !== revision) return currentResult();
    // A fetch failure has no HTTP response to classify.
    return { status: "unreachable" };
  }).finally(() => {
    refreshFlight = null;
  });
  return refreshFlight;
}

function logOut(): Promise<void> {
  if (logoutFlight) return logoutFlight;
  logoutFlight = withSessionLock(async () => {
    const { response } = await api.POST("/member/auth/logout");
    if (!response.ok) throw new Error("Logout failed");
    updateSession(null);
    share({ kind: "clear" });
  }).finally(() => {
    logoutFlight = null;
  });
  return logoutFlight;
}

export const authSession = {
  getAccessToken: () => current?.accessToken ?? null,
  getMember: (): MemberProfile | null => current?.member ?? null,
  getRestoreStatus: () => restoreStatus,
  isRestoring: () => restoreStatus === "restoring",
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setSession(session: MemberAuthSession) {
    updateSession(session);
    share({ kind: "session", session });
  },
  clear: () => updateSession(null),
  async restore(): Promise<RestoreResult> {
    updateRestoreStatus("restoring");
    const result = await refreshResult();
    if (restoreStatus === "restoring") updateRestoreStatus(result.status);
    return result.status === "signed-in" ? { status: result.status, member: result.session.member } : result;
  },
  async refresh(): Promise<MemberAuthSession | null> {
    const result = await refreshResult();
    return result.status === "signed-in" ? result.session : null;
  },
  logOut,
};
