import { Activity, ArrowDown, ArrowRight, Bot, CalendarDays, Copy, CreditCard, FlaskConical, Gauge, Headphones, Radio, ShieldCheck, UserRound, Waves, Workflow } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { developmentFeatures } from "../common/development-features";
import { createApiClient } from "../api/client";
import { AdminRequestError, readAdmin, type AdminSchemas } from "./data";
import { Inbox } from "./Inbox";
import { Metrics } from "./Metrics";
import { QueueMonitor } from "./QueueMonitor";
import { Events, Payments } from "./Operations";
import { Traffic } from "./Traffic";
import { Tag } from "./parts";
import { SupportLab, TraceExplorer } from "./SupportTrace";
import { localLab } from "./trace-api";

type Session = AdminSchemas["AdminSession"];
const anonymous = createApiClient();
const mockMode = import.meta.env.DEV && import.meta.env.MODE !== "production" && import.meta.env.VITE_USE_MOCK === "true";
const localQueue = import.meta.env.DEV && !mockMode && import.meta.env.VITE_QUEUE_LOCAL_ADMIN === "true";
const localTraffic = import.meta.env.DEV && !mockMode && import.meta.env.VITE_TRAFFIC_LOCAL_ADMIN === "true";
const connectedTraffic = localTraffic || import.meta.env.PROD;
const localLabel = localQueue ? "로컬 관제" : localTraffic ? "로컬 트래픽" : undefined;
const adminSessionKey = localQueue ? "tourist-local-queue-session"
  : localTraffic ? "tourist-local-traffic-session" : "tourist-admin-session";
type StoredSession = { session: Session; expiresAt: number };

function restoreAdmin(): StoredSession | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(adminSessionKey) ?? "null") as StoredSession | null;
    if (stored && stored.expiresAt > Date.now() && stored.session?.accessToken
      && (stored.session.role === "DEMO" || stored.session.role === "OWNER")) return stored;
    sessionStorage.removeItem(adminSessionKey);
  } catch { /* A fresh login works without session storage. */ }
}

const liveScreens = new Set([
  "/admin/queue", "/admin/payments",
  ...(developmentFeatures ? ["/admin/inbox", "/admin/bot-metrics"] : []),
]);
const navigation = [
  ...(developmentFeatures ? [
    { path: "/admin/inbox", label: "상담함", Icon: Headphones },
    { path: "/admin/bot-metrics", label: "챗봇 지표", Icon: Bot },
    { path: "/admin/support-traces", label: "LLM 추적", Icon: Workflow },
    { path: "/admin/support-lab", label: "질의 실험실", Icon: FlaskConical },
  ] : []),
  { path: "/admin/queue", label: "대기열 관제", Icon: Gauge },
  { path: "/admin/payments", label: "숙소 결제·대사", Icon: CreditCard },
  { path: "/admin/events", label: "행사 관리", Icon: CalendarDays },
  { path: "/admin/traffic", label: "트래픽 생성", Icon: Activity },
];

function Brand() {
  return <Link className="ops-brand" to="/admin" aria-label="Tourist 관리 홈">
    <span><Waves size={20} aria-hidden /></span><div><strong>Tourist</strong><small>관리 앱</small></div>
  </Link>;
}

function Login({ onLogin, expired }: { onLogin: (session: Session) => void; expired: boolean }) {
  const [username, setUsername] = useState("admin-demo");
  const [password, setPassword] = useState(localQueue ? "" : "tourist-demo");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    try {
      if (localQueue) {
        const accessToken = password.trim();
        readAdmin(await anonymous.GET("/admin/queue", { headers: { Authorization: `Bearer ${accessToken}` } }));
        onLogin({ accessToken, displayName: "로컬 관제", role: "DEMO", tokenType: "Bearer", expiresIn: 3600 });
      } else {
        onLogin(readAdmin(await anonymous.POST("/admin/auth/login", { body: { username, password } })));
      }
    } catch (error) {
      const code = error instanceof AdminRequestError ? error.code : undefined;
      if (code === "ADMIN_AUTH_REQUIRED" && localQueue) setMessage("관제 토큰을 확인해 주세요.");
      else if (code === "INVALID_CREDENTIALS") setMessage("아이디와 비밀번호를 확인해 주세요.");
      else if (code === "LOGIN_RATE_LIMITED") setMessage("로그인 시도가 너무 많아요. 잠시 뒤 다시 시도해 주세요.");
      else setMessage("로그인할 수 없어요. 잠시 후 다시 시도해 주세요.");
    } finally { setPending(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setMessage("클립보드에 복사했어요."); }
    catch { setMessage("복사할 수 없어요. 입력란의 값을 선택해 복사해 주세요."); }
  }
  return <div className="ops-login">
    <header><Brand /><Tag tone="blue">{localLabel ?? "데모 서비스 · 공개 관리자 계정"}</Tag></header>
    <div className="ops-login-center">
      <h1 className="ops-sr">Tourist 관리</h1>
      <div className="ops-login-card">
        <form onSubmit={submit}>
          <span className="ops-icon-block"><ShieldCheck aria-hidden /></span>
          <h2>관리자 로그인</h2><p>{localQueue ? "대기열 서버에 설정한 관제 토큰을 입력하세요." : "공개 계정으로 Tourist의 운영 화면을 둘러보세요."}</p>
          {!localQueue && <><label htmlFor="admin-id">아이디</label><div className="ops-login-field"><input id="admin-id" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required maxLength={100} /><button type="button" className="ops-icon-button" onClick={() => void copy("admin-demo")} aria-label="공개 아이디 복사"><Copy size={16} /></button></div></>}
          <label htmlFor="admin-secret">{localQueue ? "관제 토큰" : "비밀번호"}</label><div className="ops-login-field"><input id="admin-secret" type={!localQueue && password === "tourist-demo" ? "text" : "password"} autoComplete={localQueue ? "off" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={1024} />{!localQueue && <button type="button" className="ops-icon-button" onClick={() => void copy("tourist-demo")} aria-label="공개 비밀번호 복사"><Copy size={16} /></button>}</div>
          <button className="ops-button ops-primary" disabled={pending}>{pending ? "로그인 중…" : "로그인"}<ArrowRight size={17} aria-hidden /></button>
          {(message || expired) && <p className="ops-login-message" role="status">{message || "관리자 세션이 만료됐어요. 다시 로그인해 주세요."}</p>}
        </form>
        <aside>
          <div className="ops-login-path" aria-hidden><i /><i /><i /><i /><i /></div>
          <h3>{localQueue ? "로컬에서 확인할 수 있는 항목" : "공개 계정으로 할 수 있는 일"}</h3>
          {developmentFeatures && !localQueue && !localTraffic && <div><Headphones aria-hidden /><p><strong>상담 처리</strong><small>챗봇이 넘긴 상담을 배정받고 답장하기</small></p></div>}
          <div><Gauge aria-hidden /><p><strong>운영 현황 조회</strong><small>{localTraffic ? "가상 사용자와 실제 방문자의 대기 상태 보기" : localQueue ? "대기열과 행사 보기" : developmentFeatures ? "대기열, 챗봇 평가, 숙소 결제·대사, 행사 보기" : "대기열, 숙소 결제·대사, 행사 보기"}</small></p></div>
          {!localQueue && <div><Activity aria-hidden /><p><strong>트래픽 프리셋 실행</strong><small>가상 사용자로 붐비는 명절 예매 체험하기</small></p></div>}
        </aside>
      </div>
    </div>
  </div>;
}

export function AdminApp() {
  const [stored, setSession] = useState(restoreAdmin);
  const session = stored?.session;
  useEffect(() => {
    try {
      if (stored) sessionStorage.setItem(adminSessionKey, JSON.stringify(stored));
      else sessionStorage.removeItem(adminSessionKey);
    } catch { /* Keep the current tab session in memory. */ }
  }, [stored]);
  const [expired, setExpired] = useState(false);
  const { pathname } = useLocation();
  const token = session?.accessToken;
  const api = useMemo(() => {
    const client = createApiClient();
    client.use({
      onRequest({ request }) { if (token) request.headers.set("Authorization", `Bearer ${token}`); },
      onResponse({ response }) {
        if (response.status === 401) {
          setSession((current) => current?.session.accessToken === token ? undefined : current);
          setExpired(true);
        }
      },
    });
    return client;
  }, [token]);

  if (developmentFeatures && !session && localLab && pathname === "/admin/support-lab") {
    return <div className="ops-layout">
      <aside className="ops-nav"><Brand /></aside>
      <main className="ops-main"><div className="ops-content"><SupportLab /></div></main>
    </div>;
  }
  if (!session) return <Login expired={expired} onLogin={(next) => { setExpired(false); setSession({ session: next, expiresAt: Date.now() + next.expiresIn * 1000 }); }} />;
  const defaultPath = localQueue ? "/admin/queue"
    : localTraffic ? "/admin/traffic"
    : developmentFeatures ? "/admin/inbox" : "/admin/queue";
  const visibleNavigation = localQueue ? navigation.filter(({ path }) => path === "/admin/queue" || path === "/admin/events")
    : localTraffic ? navigation.filter(({ path }) => path === "/admin/queue" || path === "/admin/traffic")
      : navigation;
  return <div className="ops-layout">
    <aside className="ops-nav"><Brand />
      <nav aria-label="관리 메뉴">{visibleNavigation.filter(({ path }) => path !== "/admin/support-lab" || session.role === "OWNER").map(({ path, label, Icon }) =>
        <NavLink key={path} to={path} end><Icon size={18} aria-hidden />{label}</NavLink>)}</nav>
      <footer><Waves size={17} aria-hidden /><div><strong>Tourist 운영 환경</strong><small>{localQueue || localTraffic ? "로컬 연결" : "데모 데이터"}</small></div></footer>
    </aside>
    <div className="ops-main">
      <header className="ops-top"><Tag tone="blue">{localLabel ?? (session.role === "OWNER" ? "운영자 계정" : "데모 서비스 · 공개 관리자 계정")}</Tag>
        <div>{liveScreens.has(pathname) && <span><Radio size={15} aria-hidden /> 2초마다 갱신</span>}
          <details className="ops-account"><summary><span className="ops-avatar"><UserRound size={15} /></span> {localQueue || session.role === "OWNER" ? session.displayName : "공개 관리자"}<ArrowDown size={13} aria-hidden /></summary>
            <button className="ops-button" onClick={() => { setExpired(false); setSession(undefined); }}>로그아웃</button>
          </details>
        </div>
      </header>
      <div className="ops-content"><Routes>
        {developmentFeatures && !localQueue && !localTraffic && <>
          <Route path="/admin/inbox" element={<Inbox api={api} name={session.displayName} />} />
          <Route path="/admin/bot-metrics" element={<Metrics api={api} />} />
          <Route path="/admin/support-traces" element={<TraceExplorer token={session.accessToken} />} />
          {session.role === "OWNER" && <Route path="/admin/support-lab" element={<SupportLab token={session.accessToken} />} />}
        </>}
        {!localQueue && !localTraffic && <Route path="/admin/payments" element={<Payments api={api} />} />}
        {!localQueue && <Route path="/admin/traffic" element={<Traffic api={api} role={session.role} connected={connectedTraffic} showHolidayLink={!localTraffic} />} />}
        <Route path="/admin/queue" element={<QueueMonitor api={api} connected={!mockMode} showTraffic={!localQueue && (connectedTraffic || mockMode)} />} />
        {!localTraffic && <Route path="/admin/events" element={<Events api={api} role={session.role} publicCatalog={localQueue} />} />}
        <Route path="*" element={<Navigate to={defaultPath} replace />} />
      </Routes></div>
    </div>
  </div>;
}
