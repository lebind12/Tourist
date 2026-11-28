import { ArrowRight, CalendarDays, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { authSession } from "../common/auth/session";
import { loginSpring } from "../common/design/motion";
import { AuthForm } from "./pages/AuthForm";
import { useMember, useSessionStatus } from "./session";
import type { ServiceContext } from "./state";
import { SupportWidget } from "./support/SupportWidget";
import { ServiceHeader } from "./ui/ServiceHeader";
import { ShoreArt } from "./ui/ServiceBrand";
import "./service.css";

type LoginIntent = { resume?: () => void; returnTo?: string; opener: HTMLElement | null };
const holidayCookie = "tourist_hide_holiday";

function HolidayCard({ dismiss }: { dismiss: (persist: boolean) => void }) {
  return <aside className="service-holiday" aria-labelledby="service-holiday-title">
    <span className="service-symbol"><CalendarDays size={20} aria-hidden /></span>
    <div><h2 id="service-holiday-title">2027 설 특별 예매</h2><p>오픈 <strong>1/10 10:00</strong></p></div>
    <button type="button" className="service-icon-button" aria-label="명절 알림 닫기" onClick={() => dismiss(false)}><X size={16} aria-hidden /></button>
    <footer>
      <a className="service-text-link" href="/holiday">특별 예매 보러 가기 <ArrowRight size={13} aria-hidden /></a>
      <button type="button" className="service-text-link" onClick={() => dismiss(true)}>3일간 보이지 않기</button>
    </footer>
  </aside>;
}

function LoginPanel({ intent, close, success }: { intent: LoginIntent; close: () => void; success: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="service-login-dialog" aria-labelledby="service-login-title"
    onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <motion.section className="service-login-panel" initial={reduced ? false : { y: "-105%" }} animate={{ y: 0 }} transition={reduced ? { duration: 0 } : loginSpring}>
      <ShoreArt />
      <div className="service-login-copy">
        <button type="button" className="service-icon-button" aria-label="로그인 닫기" onClick={close}><X size={19} aria-hidden /></button>
        <h2 id="service-login-title">로그인하고 여행을 이어가세요</h2>
        <AuthForm onSuccess={success} signupState={intent.returnTo ? { returnTo: intent.returnTo } : undefined} />
      </div>
    </motion.section>
  </dialog>;
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const member = useMember();
  const status = useSessionStatus();
  const [login, setLogin] = useState<LoginIntent>();
  const [hiddenHoliday, setHiddenHoliday] = useState(() => document.cookie.split("; ").includes(holidayCookie + "=1"));
  const [revision, setRevision] = useState(0);
  const home = location.pathname === "/";
  const map = home && ["q", "attractionId", "lodgingId", "routeId"].some((key) => new URLSearchParams(location.search).get(key));
  const gated = /^\/(cart|reservations|me)(\/|$)/.test(location.pathname);
  const staticFrame = !home && (!gated || !member);

  useEffect(() => { void authSession.restore(); }, []);
  useEffect(() => { setLogin(undefined); }, [location.key]);

  function openLogin(resume?: () => void, returnTo?: string) {
    setLogin({ resume, returnTo, opener: document.activeElement instanceof HTMLElement ? document.activeElement : null });
  }

  function closeLogin() {
    setLogin(undefined);
    const opener = login?.opener;
    requestAnimationFrame(() => opener?.focus());
  }

  const context: ServiceContext = { openLogin, refreshNotifications: () => setRevision((value) => value + 1) };
  const headerLogin = () => home ? openLogin() : navigate("/login", { state: { returnTo: location.pathname + location.search } });
  return <div className={"service-shell" + (map ? " service-map" : home ? " service-landing" : "")}>
    <ServiceHeader staticFrame={staticFrame} revision={revision} onLogin={headerLogin} />
    <main className="service-content"><Outlet context={context} /></main>
    {home && !map && !hiddenHoliday && !login && <HolidayCard dismiss={(persist) => {
      if (persist) document.cookie = holidayCookie + "=1; max-age=259200; path=/; SameSite=Lax";
      setHiddenHoliday(true);
    }} />}
    {(home || (gated && member)) && <SupportWidget memberId={member?.id} requireLogin={openLogin} onCancelled={context.refreshNotifications} />}
    {login && <LoginPanel intent={login} close={closeLogin} success={() => {
      const resume = login.resume;
      closeLogin();
      if (resume) requestAnimationFrame(resume);
    }} />}
    {home && status === "unreachable" && <p className="service-connection" role="status">연결이 불안정해요. 다시 로그인할 수 있어요.</p>}
  </div>;
}
