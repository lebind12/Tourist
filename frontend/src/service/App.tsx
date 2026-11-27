import { useEffect, useSyncExternalStore } from "react";
import { Link, Outlet } from "react-router";
import { authSession } from "../common/auth/session";

export function App() {
  const member = useSyncExternalStore(authSession.subscribe, authSession.getMember);
  useEffect(() => {
    void authSession.restore();
  }, []);

  return (
    <>
      <header>
        <nav aria-label="주 메뉴">
          <Link to="/">Tourist</Link>{" · "}
          <Link to={member ? "/me" : "/login"}>{member ? "내 정보" : "로그인"}</Link>
        </nav>
      </header>
      <Outlet />
    </>
  );
}
