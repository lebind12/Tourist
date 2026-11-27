import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router";
import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";
import { authSession } from "../../common/auth/session";
import { authErrorMessages } from "./AuthForm";

type MemberProfile = components["schemas"]["MemberProfile"];
const api = createAuthedClient();

export function MePage() {
  const member = useSyncExternalStore(authSession.subscribe, authSession.getMember);
  const restoreStatus = useSyncExternalStore(authSession.subscribe, authSession.getRestoreStatus);
  const [profile, setProfile] = useState<MemberProfile>();
  const [loadError, setLoadError] = useState<string>();
  const [logoutError, setLogoutError] = useState<string>();
  const [loggingOut, setLoggingOut] = useState(false);
  const memberId = member?.id;

  useEffect(() => {
    if (!memberId) return;
    const request = new AbortController();

    async function loadProfile() {
      try {
        const { data, error } = await api.GET("/member/me", { signal: request.signal });
        if (request.signal.aborted) return;
        if (data) {
          setProfile(data);
          setLoadError(undefined);
        } else {
          setLoadError(error ? authErrorMessages[error.code] : "내 정보를 불러오지 못했어요.");
        }
      } catch {
        if (!request.signal.aborted) setLoadError("내 정보를 불러오지 못했어요.");
      }
    }

    void loadProfile();
    return () => request.abort();
  }, [memberId]);

  async function logOut() {
    setLoggingOut(true);
    setLogoutError(undefined);
    try {
      await authSession.logOut();
    } catch {
      setLogoutError("로그아웃하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setLoggingOut(false);
    }
  }

  if (!member && restoreStatus === "restoring") return <p role="status">세션을 확인하는 중이에요.</p>;
  if (!member && restoreStatus === "unreachable") {
    return <>
      <p role="alert">서버에 연결할 수 없어요</p>
      <button type="button" onClick={() => void authSession.restore()}>다시 시도</button>
    </>;
  }
  if (!member) return <Navigate to="/login" replace />;

  const shown = profile?.id === member.id ? profile : member;
  return (
    <>
      <h1>내 정보</h1>
      <p>{shown.displayName}</p>
      {shown.email && <p>{shown.email}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {logoutError && <p role="alert">{logoutError}</p>}
      <button type="button" disabled={loggingOut} onClick={() => void logOut()}>로그아웃</button>
    </>
  );
}
