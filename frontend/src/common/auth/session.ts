import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";

type MemberAuthSession = components["schemas"]["MemberAuthSession"];
type MemberProfile = components["schemas"]["MemberProfile"];
type SessionMessage = { kind: "session"; session: MemberAuthSession } | { kind: "clear" };

const api = createApiClient();
const listeners = new Set<() => void>();
const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("tourist-auth")
  : null;
let current: MemberAuthSession | null = null;
let revision = 0;
let refreshFlight: Promise<MemberAuthSession | null> | null = null;
let logoutFlight: Promise<void> | null = null;

function updateSession(session: MemberAuthSession | null) {
  current = session;
  revision += 1;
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

function refresh(): Promise<MemberAuthSession | null> {
  if (logoutFlight) return Promise.resolve(null);
  if (refreshFlight) return refreshFlight;

  const startedAt = revision;
  refreshFlight = withSessionLock(async () => {
    if (startedAt !== revision) return current;
    const { data, response } = await api.POST("/member/auth/refresh");
    if (startedAt !== revision) return current;
    if (data) {
      updateSession(data);
      share({ kind: "session", session: data });
      return data;
    }
    if (response.status === 401) {
      updateSession(null);
      share({ kind: "clear" });
    }
    return null;
  }).catch(() => null).finally(() => {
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
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setSession(session: MemberAuthSession) {
    updateSession(session);
    share({ kind: "session", session });
  },
  clear: () => updateSession(null),
  async restore(): Promise<MemberProfile | null> {
    return (await refresh())?.member ?? null;
  },
  refresh,
  logOut,
};
