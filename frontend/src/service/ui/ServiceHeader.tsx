import { ArrowLeft, ChevronDown, LogOut, ShoppingBag, TicketCheck, UserRound, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { authSession } from "../../common/auth/session";
import { useMember } from "../session";
import { Notifications } from "./Notifications";
import { ServiceBrand } from "./ServiceBrand";

export function ServiceHeader({ staticFrame, revision, onLogin }: { staticFrame: boolean; revision: number; onLogin: () => void }) {
  const member = useMember();
  const location = useLocation();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !host.current?.contains(event.target)) setExpanded(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [expanded]);

  async function logout() {
    setError("");
    try { await authSession.logOut(); setExpanded(false); }
    catch { setError("로그아웃하지 못했어요. 다시 시도해 주세요."); }
  }

  return <header className={"service-header" + (staticFrame ? " service-header-static" : "")}>
    <ServiceBrand />
    {staticFrame ? <Link to="/" className="service-text-link"><ArrowLeft size={16} aria-hidden /> 메인으로</Link>
      : <div className="service-account-tools">
        <div className="service-account" ref={host} onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) { setExpanded(false); toggle.current?.focus(); }
        }}>
          {member ? <button type="button" className="service-account-trigger" ref={toggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <UserRound size={15} aria-hidden /> {member.kind === "trial" ? "체험 계정" : member.displayName + "님"} <ChevronDown size={13} aria-hidden />
          </button> : <button type="button" className="service-account-trigger" onClick={onLogin}><UserRound size={15} aria-hidden /> 로그인</button>}
          {member && expanded && <nav className="service-popover account-popover" aria-label="계정 메뉴">
            <Link to="/cart" onClick={() => setExpanded(false)}><ShoppingBag size={16} aria-hidden /> 장바구니</Link>
            <Link to="/reservations" onClick={() => setExpanded(false)}><TicketCheck size={16} aria-hidden /> 내 예약</Link>
            {member.kind === "trial" && <Link to="/signup" state={{ returnTo: location.pathname, upgrading: true }} onClick={() => setExpanded(false)}>
              <UserRoundPlus size={16} aria-hidden /> 정식 회원으로 전환</Link>}
            <button type="button" onClick={() => void logout()}><LogOut size={16} aria-hidden /> 로그아웃</button>
            {error && <span role="alert">{error}</span>}
          </nav>}
        </div>
        <Notifications key={member?.id ?? "guest"} memberId={member?.id} revision={revision} onGuest={onLogin} />
      </div>}
  </header>;
}
