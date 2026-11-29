import { ArrowLeft, ArrowRight, Bot, Clock3, FileText, Send, ThumbsDown, ThumbsUp, Ticket } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Badge, Button } from "../../common/ui";
import { CancellationDialog } from "../bookings/CancellationDialog";
import {
  bookingApi, clockLabel, requestData, reservationPath, shortDate, useBookingData, type Reservation,
} from "../bookings/data";
import { connectSupport, loadConversation, statusLabels, supportApi, type Conversation, type Handoff, type Message, type Reaction, type Snapshot } from "./api";

const quickReplies = [
  { label: "내 예약 조회", text: "내 예약 조회" },
  { label: "취소·환불 규정", text: "설 열차표 취소하면 수수료 있어요?" },
  { label: "명절 승차권", text: "명절 승차권" },
  { label: "상담원 연결", text: "상담원 연결해 주세요" },
];
const pollMs = 2000;

export function AgentAvatar({ name, tone = "mint" }: { name: string; tone?: "mint" | "sand" | "blue" }) {
  return <span className="support-avatar" data-tone={tone} aria-hidden>{name.slice(0, 1)}</span>;
}

export function SupportRoom({ initial, memberId, onBack, onConversation, onCancelled, onCancellationNavigate }: {
  initial: Conversation; memberId: string; onBack: () => void; onConversation: (state: Conversation) => void;
  onCancelled: (reservation: Reservation) => void; onCancellationNavigate: () => void;
}) {
  const id = initial.id;
  const [snapshot, setSnapshot] = useState<Snapshot>({ conversation: initial, messages: [] });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState(false);
  const [cancelling, setCancelling] = useState<Reservation>();
  const [bookingVersion, setBookingVersion] = useState(0);
  const busyRequest = useRef<AbortController>(null);
  const readVersion = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const roomBack = useRef<HTMLButtonElement>(null);
  const atEnd = useRef(true);
  const followNext = useRef(false);

  useLayoutEffect(() => { roomBack.current?.focus(); }, []);

  const sync = useCallback(async (signal: AbortSignal) => {
    const version = ++readVersion.current;
    try {
      const next = await loadConversation(id, signal);
      if (signal.aborted || version !== readVersion.current) return true;
      setSnapshot((current) => next.conversation.revision >= current.conversation.revision ? next : current);
      setRefreshError(false);
      onConversation(next.conversation);
      return true;
    } catch {
      if (signal.aborted || version !== readVersion.current) return true;
      setRefreshError(true);
      return false;
    }
  }, [id, onConversation]);

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    let dirty = true;
    let connected = false;
    function read() {
      if (document.hidden || busyRequest.current || reading || controller.signal.aborted) return;
      reading = true;
      dirty = false;
      void sync(controller.signal).then((updated) => {
        reading = false;
        if (!updated) dirty = true;
        else if (dirty) read();
      });
    }
    function refresh() {
      dirty = true;
      read();
    }
    read();
    connectSupport(id, initial.revision, controller.signal, refresh, (active) => {
      connected = active;
      if (active) refresh();
    });
    const interval = window.setInterval(() => {
      if (!connected || dirty) read();
    }, pollMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      busyRequest.current?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id, initial.revision, sync]);

  const { conversation, messages } = snapshot;
  const lastMessage = messages.at(-1)?.id;

  useLayoutEffect(() => {
    const node = log.current;
    if (node && (atEnd.current || followNext.current)) {
      node.scrollTop = node.scrollHeight;
      atEnd.current = true;
    }
    followNext.current = false;
  }, [lastMessage, conversation.status]);

  async function act(work: (signal: AbortSignal) => Promise<void>, failure: string) {
    if (busyRequest.current) return;
    const controller = new AbortController();
    busyRequest.current = controller;
    readVersion.current += 1;
    setBusy(true);
    setError("");
    try {
      await work(controller.signal);
      if (!controller.signal.aborted) await sync(controller.signal);
    } catch {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      busyRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function send(value: string) {
    if (!value.trim()) return;
    void act(async (signal) => {
      const updated = requestData(await supportApi.POST("/support/conversations/{conversationId}/messages", {
        params: { path: { conversationId: id } }, body: { text: value.trim() }, signal,
      }), "메시지를 보내지 못했어요.");
      if (!signal.aborted) {
        followNext.current = true;
        setSnapshot((current) => ({ ...current, messages: updated.items }));
        setText("");
      }
    }, "메시지를 보내지 못했어요. 다시 시도해 주세요.");
  }

  function react(message: Message, next: Reaction) {
    void act(async (signal) => {
      const updated = requestData(await supportApi.PUT("/support/conversations/{conversationId}/messages/{messageId}/reaction", {
        params: { path: { conversationId: id, messageId: message.id } },
        body: { reaction: message.reaction === next ? null : next }, signal,
      }), "반응을 저장하지 못했어요.");
      if (!signal.aborted) setSnapshot((current) => ({
        ...current, messages: current.messages.map((row) => row.id === updated.id ? updated : row),
      }));
    }, "반응을 저장하지 못했어요. 다시 시도해 주세요.");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(text);
  }

  const handoffAt = conversation.handoff?.at;
  const firstAfterHandoff = handoffAt ? messages.findIndex((message) => message.role === "AGENT" || Date.parse(message.createdAt) > Date.parse(handoffAt)) : -1;
  const handoffIndex = firstAfterHandoff < 0 ? messages.length : firstAfterHandoff;

  return <>
    <div className="support-room-header">
      <button type="button" ref={roomBack} className="service-icon-button" aria-label="대화 목록으로" onClick={onBack}><ArrowLeft size={15} aria-hidden /></button>
      <div><strong>{conversation.topic}</strong><small>#{conversation.id} · {conversation.customer}</small></div>
      <span className="support-state" data-state={conversation.status}>{statusLabels[conversation.status]}</span>
    </div>
    <div className="support-log" role="log" aria-label="상담 메시지" ref={log} onScroll={(event) => {
      const node = event.currentTarget;
      atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 50;
    }}>
      {!messages.length && <div className="support-first">
        <span className="support-bot-avatar"><Bot size={22} aria-hidden /></span>
        <p>궁금한 내용을 입력하거나 아래 항목을 선택해 주세요.</p>
      </div>}
      {messages.map((message, index) => <div key={message.id}>
        {conversation.handoff && index === handoffIndex && <HandoffNote handoff={conversation.handoff} waiting={false} />}
        <MessageBubble message={message} busy={busy} react={(value) => react(message, value)}
          bookingVersion={bookingVersion} onCancel={setCancelling} />
      </div>)}
      {conversation.handoff && handoffIndex === messages.length && <HandoffNote handoff={conversation.handoff} waiting={conversation.status === "WAITING_AGENT"} />}
      {conversation.status === "RESOLVED" && <Satisfaction storageKey={"tourist-support-rating:" + memberId + ":" + id} />}
    </div>
    {error ? <p className="support-error" role="alert">{error}</p>
      : refreshError && <p className="support-error" role="status">대화를 갱신하지 못했어요. 잠시 뒤 다시 확인할게요.</p>}
    {conversation.status !== "RESOLVED" && <div className="support-compose">
      {conversation.status === "BOT" && <div aria-label="빠른 선택" className="support-quick">
        {quickReplies.map(({ label, text: value }) => <button type="button" key={label} disabled={busy} onClick={() => send(value)}>{label}</button>)}
      </div>}
      <form onSubmit={submit}>
        <input value={text} maxLength={2000} aria-label="상담 메시지" placeholder="메시지를 입력해 주세요" onChange={(event) => setText(event.target.value)} />
        <button type="submit" aria-label="보내기" disabled={busy || !text.trim()}><Send size={17} aria-hidden /></button>
      </form>
    </div>}
    {cancelling && <CancellationDialog reservation={cancelling} onClose={() => setCancelling(undefined)} onNavigate={onCancellationNavigate} onCancelled={(reservation) => {
      setBookingVersion((version) => version + 1);
      onCancelled(reservation);
    }} />}
  </>;
}

function MessageBubble({ message, busy, react, bookingVersion, onCancel }: {
  message: Message; busy: boolean; react: (value: Reaction) => void; bookingVersion: number; onCancel: (booking: Reservation) => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const ruleId = useId();
  const rule = message.citations.find((citation) => citation.id === expanded);
  const note = useRef<HTMLElement>(null);

  useEffect(() => { if (expanded) note.current?.scrollIntoView({ block: "nearest" }); }, [expanded]);

  return <article className="support-message" data-role={message.role}>
    {message.role === "BOT" && <span className="support-bot-avatar"><Bot size={17} aria-hidden /></span>}
    {message.role === "AGENT" && <AgentAvatar name={message.author} tone="blue" />}
    <div className="support-message-content">
      <small>{message.role === "BOT" ? "챗봇" : message.author}</small>
      <p className="support-bubble">{message.text}</p>
      {message.citations.length > 0 && <div className="support-citations" onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          setExpanded(undefined);
        }
      }}>
        {message.citations.map((citation) => <button type="button" key={citation.id} aria-expanded={expanded === citation.id}
          aria-controls={expanded === citation.id ? ruleId : undefined}
          onClick={() => setExpanded((current) => current === citation.id ? undefined : citation.id)}>
          <FileText size={13} aria-hidden /> {citation.article}
        </button>)}
        {rule && <section id={ruleId} ref={note} className="support-rule" aria-label="규정 본문">
          <strong>{rule.article}</strong><p>{rule.text}</p>
        </section>}
      </div>}
      {message.reservationId && <ReservationCard key={bookingVersion} id={message.reservationId} onCancel={onCancel} />}
      {message.role === "BOT" && <div className="support-reactions" role="group" aria-label="챗봇 답변 평가">
        <button type="button" aria-label="도움이 됐어요" disabled={busy} aria-pressed={message.reaction === "LIKE"} onClick={() => react("LIKE")}>
          <ThumbsUp size={14} aria-hidden /></button>
        <button type="button" aria-label="도움이 되지 않았어요" disabled={busy} aria-pressed={message.reaction === "DISLIKE"} onClick={() => react("DISLIKE")}>
          <ThumbsDown size={14} aria-hidden /></button>
      </div>}
    </div>
  </article>;
}

function ReservationCard({ id, onCancel }: { id: string; onCancel: (booking: Reservation) => void }) {
  const load = useCallback(async (signal: AbortSignal) => requestData(
    await bookingApi.GET("/cart/reservations/{reservationId}", { params: { path: { reservationId: id } }, signal }),
    "예약을 불러오지 못했어요.",
  ), [id]);
  const { result } = useBookingData(load);
  const booking = result.state === "ready" ? result.data : undefined;
  return <div className="support-booking">
    <span><Ticket size={14} aria-hidden />{id}{booking?.kind === "HOLIDAY" && " · 2027 설 특별 예매"}</span>
    {booking ? <>
      <strong>{booking.title}</strong>
      <span>{shortDate(booking.startsAt)} {clockLabel(booking.startsAt)} · {booking.party} <Badge kind={booking.status} /></span>
      {booking.status === "CONFIRMED"
        ? <Button variant="text" onClick={() => onCancel(booking)}>취소 확인 화면으로 <ArrowRight size={13} aria-hidden /></Button>
        : <Link className="service-text-link" to={reservationPath(id)}>예약 상세 보기 <ArrowRight size={13} aria-hidden /></Link>}
    </> : result.state === "loading" ? <span>예약을 확인하고 있어요.</span>
      : <Link to={reservationPath(id)} className="service-text-link">예약 상세 보기 <ArrowRight size={13} aria-hidden /></Link>}
  </div>;
}

function HandoffNote({ handoff, waiting }: { handoff: Handoff; waiting: boolean }) {
  return <div className="support-handoff">
    <p className="support-handoff-line">상담원에게 인계됨 · 사유: {handoff.reason}</p>
    <div><strong>상담원에게 전달한 내용</strong>
      {handoff.reservationId && <p>예약 {handoff.reservationId} · {handoff.reservationTitle}
        {handoff.reservationStatus && <> · <Badge kind={handoff.reservationStatus} /></>}</p>}
      <p>질문 요약: {handoff.summary}</p>
    </div>
    {waiting && <p className="support-waiting"><Clock3 size={13} aria-hidden /> 상담원 연결을 기다리고 있어요</p>}
  </div>;
}

function Satisfaction({ storageKey }: { storageKey: string }) {
  const [answer, setAnswer] = useState(() => sessionStorage.getItem(storageKey));
  function choose(value: string) {
    sessionStorage.setItem(storageKey, value);
    setAnswer(value);
  }
  return <div className="support-satisfaction"><strong>상담은 어떠셨나요?</strong>
    <div><button type="button" aria-pressed={answer === "good"} onClick={() => choose("good")}>좋았어요</button>
      <button type="button" aria-pressed={answer === "poor"} onClick={() => choose("poor")}>아쉬워요</button></div>
  </div>;
}
