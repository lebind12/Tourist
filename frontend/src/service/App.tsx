import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, Outlet } from "react-router";
import { authSession } from "../common/auth/session";

export function App() {
  const member = useSyncExternalStore(authSession.subscribe, authSession.getMember);
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    let active = true;
    void authSession.restore().finally(() => {
      if (active) setRestoring(false);
    });
    return () => { active = false; };
  }, []);

  return (
    <>
      <header>
        <nav aria-label="주 메뉴">
          <Link to="/">Tourist</Link>{" · "}
          <Link to={member ? "/me" : "/login"}>{member ? "내 정보" : "로그인"}</Link>
        </nav>
      </header>
      <Outlet context={restoring} />
    </>
  );
}
