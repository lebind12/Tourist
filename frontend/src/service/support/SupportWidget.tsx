import { ArrowRight, Bot, ChevronRight, Clock3, Home, MessageCircle, Waves, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../../common/ui";
import { requestData, type Reservation } from "../bookings/data";
import { authSession } from "../../common/auth/session";
import { loadConversations, statusLabels, supportApi, type Conversation } from "./api";
import { AgentAvatar, SupportRoom } from "./SupportRoom";
import "./support.css";

type WidgetProps = { memberId?: string; requireLogin: (resume: () => void) => void; onCancelled: (reservation: Reservation) => void };
type View = "home" | "list";

export function SupportWidget({ memberId, requireLogin, onCancelled }: WidgetProps) {
  const [open, setOpen] = useState(false);
  const [startAfterLogin, setStartAfterLogin] = useState(false);
  const dismiss = useRef<HTMLButtonElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const reduced = useReducedMotion();

  useEffect(() => { if (open) dismiss.current?.focus(); }, [open]);

  function close() {
    setOpen(false);
    setStartAfterLogin(false);
    launcher.current?.focus();
  }

  return <div className="service-support" onKeyDown={(event) => {
    if (open && event.key === "Escape" && !event.defaultPrevented) close();
  }}>
    {open && <motion.section id={panelId} className="support-panel" aria-label="Tourist 상담"
      initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .22 }}>
      <header className="support-header"><span><Waves size={19} aria-hidden /></span><h2>Tourist 상담</h2>
        <button type="button" ref={dismiss} className="service-icon-button" aria-label="상담 창 닫기" onClick={close}><X size={18} aria-hidden /></button></header>
      {memberId ? <MemberSupport key={memberId} memberId={memberId} startAfterLogin={startAfterLogin}
        consumeStart={() => setStartAfterLogin(false)} onCancelled={onCancelled} onCancellationNavigate={close} />
        : <GuestSupport start={() => requireLogin(() => setStartAfterLogin(true))} />}
    </motion.section>}
    <button type="button" className="service-chat-dock" ref={launcher} aria-label={open ? "상담 위젯 닫기" : "상담 챗봇"}
      aria-controls={open ? panelId : undefined} aria-expanded={open} onClick={() => open ? close() : setOpen(true)}>
      {open ? <X size={23} aria-hidden /> : <MessageCircle size={24} aria-hidden />}
    </button>
  </div>;
}

function SupportNavigation({ view, choose }: { view: View; choose: (view: View) => void }) {
  return <nav className="support-nav" aria-label="상담 보기">
    <button type="button" aria-current={view === "home" ? "page" : undefined} onClick={() => choose("home")}><Home size={16} aria-hidden />홈</button>
    <button type="button" aria-current={view === "list" ? "page" : undefined} onClick={() => choose("list")}><MessageCircle size={16} aria-hidden />대화</button>
  </nav>;
}

function GuestSupport({ start }: { start: () => void }) {
  const [view, choose] = useState<View>("home");
  return <>
    <SupportNavigation view={view} choose={choose} />
    {view === "home" ? <SupportHome start={start} /> : <div className="support-home">
      <p>로그인하면 진행 중인 상담과 지난 대화를 볼 수 있어요.</p>
      <Button onClick={start}>로그인하고 문의하기</Button>
    </div>}
  </>;
}

function SupportHome({ start, resume, pending = false, error }: {
  start: () => void; resume?: () => void; pending?: boolean; error?: string;
}) {
  return <div className="support-home">
    <div className="support-welcome"><span><Waves size={24} aria-hidden /></span>
      <h3>안녕하세요, Tourist예요</h3><p>예약을 확인하거나 이용 방법을 물어보세요.</p>
      <Button disabled={pending} onClick={start}>문의하기 <ArrowRight size={16} aria-hidden /></Button>
    </div>
    {resume && <div className="support-continue"><strong><MessageCircle size={16} aria-hidden /> 진행 중인 상담이 있어요</strong>
      <Button variant="text" onClick={resume}>이어서 보기 <ChevronRight size={13} aria-hidden /></Button>
    </div>}
    {error && <p role="alert" className="support-error">{error}</p>}
    <section className="support-hours">
      <h3><Clock3 size={17} aria-hidden /> 운영 시간</h3>
      <dl><div><dt>챗봇</dt><dd>24시간</dd></div><div><dt>상담원</dt><dd>평일 10:00~18:00</dd></div>
        <div><dt>평균 응답</dt><dd>약 3분</dd></div></dl>
      <div className="support-team" aria-label="상담원 민지, 지수, 유나">
        <AgentAvatar name="민지" /><AgentAvatar name="지수" tone="sand" /><AgentAvatar name="유나" tone="blue" /><span>Tourist 상담팀</span>
      </div>
    </section>
    <p className="support-public-note">데모 서비스라서 상담 내용이 공개 관리자 화면에 보여요</p>
  </div>;
}

function ThreadList({ rows, choose, extra }: { rows: Conversation[]; choose: (row: Conversation) => void; extra: ReactNode }) {
  return <div className="support-threads">
    {extra}
    {(["active", "past"] as const).map((section) => {
      const list = rows.filter((row) => (row.status === "RESOLVED") === (section === "past"));
      return <section key={section}><h3>{section === "active" ? "진행 중" : "지난 대화"}</h3>
        {list.length ? list.map((row) => <button type="button" key={row.id} onClick={() => choose(row)}>
          <span className="support-bot-avatar"><Bot size={17} aria-hidden /></span>
          <span><strong>{row.topic}</strong><small>#{row.id}{row.lastMessage && " · " + row.lastMessage}</small></span>
          <span className="support-state" data-state={row.status}>{statusLabels[row.status]}</span>
          <ChevronRight size={13} aria-hidden />
        </button>) : <p>{section === "active" ? "진행 중인 상담이 없어요." : "지난 대화가 없어요."}</p>}
      </section>;
    })}
  </div>;
}

function MemberSupport({ memberId, startAfterLogin, consumeStart, onCancelled, onCancellationNavigate }: {
  memberId: string; startAfterLogin: boolean; consumeStart: () => void; onCancelled: WidgetProps["onCancelled"]; onCancellationNavigate: () => void;
}) {
  const [view, setView] = useState<View>("home");
  const [rows, setRows] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  const changeConversation = useCallback((conversation: Conversation) => {
    setRows((previous) => {
      const former = previous.find((row) => row.id === conversation.id);
      if (former && former.revision >= conversation.revision) return previous;
      return [conversation, ...previous.filter((row) => row.id !== conversation.id)];
    });
  }, []);

  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    void loadConversations(controller.signal).then((list) => {
      if (!controller.signal.aborted) { setRows(list); setError(""); }
    }).catch(() => { if (!controller.signal.aborted) setError("상담 목록을 불러오지 못했어요."); });
    return () => controller.abort();
  }, [selected, view]);

  const start = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const list = await loadConversations();
      if (authSession.getMember()?.id !== memberId) return;
      const active = list.find((row) => row.status !== "RESOLVED");
      const conversation = active ?? requestData(await supportApi.POST("/support/conversations", {
        body: { topic: "예약 상담" },
      }), "상담을 시작하지 못했어요.");
      if (authSession.getMember()?.id !== memberId) return;
      changeConversation(conversation);
      setSelected(conversation);
      setView("list");
    } catch {
      setError("상담을 시작하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
      inFlight.current = false;
    }
  }, [changeConversation, memberId]);

  useEffect(() => {
    if (startAfterLogin) { consumeStart(); void start(); }
  }, [startAfterLogin, consumeStart, start]);

  const active = rows.find((row) => row.status !== "RESOLVED");
  function enter(row: Conversation) { setSelected(row); setView("list"); }
  function choose(next: View) { setSelected(undefined); setView(next); }

  return <>
    <SupportNavigation view={view} choose={choose} />
    {selected ? <SupportRoom key={selected.id} initial={selected} memberId={memberId}
      onBack={() => choose("list")} onConversation={changeConversation} onCancelled={onCancelled} onCancellationNavigate={onCancellationNavigate} />
      : view === "home" ? <SupportHome start={() => void start()} pending={pending} error={error} resume={active ? () => enter(active) : undefined} />
      : <ThreadList rows={rows} choose={enter} extra={<>
        {error && <p role="alert" className="support-error">{error}</p>}
        <Button variant="secondary" disabled={pending} onClick={() => void start()}>문의하기 <ArrowRight size={15} aria-hidden /></Button>
      </>} />}
  </>;
}
