import { ArrowUpRight, Bot, CheckCircle2, Clock3, Headphones, Inbox as InboxIcon, Send, Ticket, ThumbsDown, ThumbsUp, UserRound, UserRoundPlus } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { clock, readAdmin, type AdminApi, type AdminSchemas, useAdminData } from "./data";
import { Drawer, LoadNotice, PageTitle, Tag } from "./parts";

type Conversation = AdminSchemas["SupportConversation"];
type Message = AdminSchemas["SupportMessage"];
type Handoff = AdminSchemas["SupportHandoff"];
const states = {
  BOT: { title: "챗봇 응답 중", tone: "blue" },
  WAITING_AGENT: { title: "상담원 대기", tone: "amber" },
  ASSIGNED: { title: "상담 중", tone: "blue" },
  RESOLVED: { title: "해결됨", tone: "mint" },
};
const reservations = { CONFIRMED: "확정", PAYMENT_CHECKING: "결제 확인 중", EXPIRED: "만료", CANCELLED: "취소" };

function Status({ row }: { row: Conversation }) {
  return <Tag tone={states[row.status].tone}>{states[row.status].title}</Tag>;
}

function Bubble({ row }: { row: Message }) {
  const Icon = row.role === "BOT" ? Bot : row.role === "AGENT" ? Headphones : UserRound;
  return <div className="ops-bubble-row" data-role={row.role}>
    <span className="ops-avatar"><Icon size={14} aria-hidden /></span>
    <div className="ops-bubble">
      {row.role !== "MEMBER" && <strong>{row.author} <small>{row.role === "BOT" ? "봇" : "상담원"}</small></strong>}
      <p>{row.text}</p>
      {(row.citations.length > 0 || row.reaction) && <div className="ops-citations">
        {row.citations.map((citation) => <details key={citation.id}><summary>{citation.article}</summary><p>{citation.text}</p></details>)}
        {row.reaction === "LIKE" && <span aria-label="좋아요"><ThumbsUp size={14} /></span>}
        {row.reaction === "DISLIKE" && <span aria-label="싫어요" className="ops-downvote"><ThumbsDown size={14} /></span>}
      </div>}
      {row.role === "BOT" && <Link className="ops-text-button" to={`/admin/support-traces?messageId=${encodeURIComponent(row.id)}`}>추적 보기</Link>}
      {row.reservationId && <div className="ops-reservation-mini"><Ticket size={14} aria-hidden /> 관련 예약 {row.reservationId}</div>}
    </div>
  </div>;
}

function HandoffNote({ handoff }: { handoff: Handoff }) {
  return <div className="ops-handoff">
    <div><Headphones size={14} aria-hidden /> 상담원에게 인계됨 · 사유: {handoff.reason}</div>
    <dl>{handoff.reservationId && <><dt>예약</dt><dd>{handoff.reservationId} · {handoff.reservationTitle} {handoff.reservationStatus && `· ${reservations[handoff.reservationStatus]}`}</dd></>}
      <dt>질문 요약</dt><dd>{handoff.summary}</dd></dl>
  </div>;
}

function Transcript({ conversation, messages }: AdminSchemas["AdminInboxDetail"]) {
  const handoff = conversation.handoff;
  const handoffBefore = handoff ? messages.findIndex((message) => message.role === "AGENT" || message.createdAt > handoff.at) : -1;
  return <>
    {messages.map((message, index) => <Fragment key={message.id}>
      {handoff && index === handoffBefore && <HandoffNote handoff={handoff} />}
      <Bubble row={message} />
    </Fragment>)}
    {handoff && handoffBefore === -1 && <HandoffNote handoff={handoff} />}
    {conversation.status === "WAITING_AGENT" && <p className="ops-thread-state"><Clock3 size={14} aria-hidden /> 상담원 연결을 기다리고 있어요</p>}
    {conversation.status === "ASSIGNED" && !messages.some((message) => message.role === "AGENT") && <p className="ops-thread-state"><Headphones size={14} aria-hidden /> 상담원 {conversation.agent} 님이 배정되었어요</p>}
    {conversation.status === "RESOLVED" && <p className="ops-thread-state"><CheckCircle2 size={14} aria-hidden /> 상담이 해결되었어요</p>}
  </>;
}

function Customer({ row }: { row: Conversation }) {
  const handoff = row.handoff;
  return <aside className="ops-customer" aria-label="고객 정보">
    <h2><UserRound size={16} aria-hidden /> 고객 정보</h2>
    <div className="ops-customer-avatar"><span className="ops-avatar"><UserRound size={22} aria-hidden /></span><div><strong>{row.customer}</strong><small>상담 사용자</small></div></div>
    <section><h3>관련 예약</h3>{handoff?.reservationId ? <article>
      <div><Ticket size={17} aria-hidden />{handoff.reservationStatus && <Tag tone="mint">{reservations[handoff.reservationStatus]}</Tag>}</div>
      <strong>{handoff.reservationId}</strong><p>{handoff.reservationTitle}</p>
    </article> : <p>관련 예약이 없어요.</p>}</section>
    <section><h3>인계 정보</h3>{handoff ? <dl><dt>인계 사유</dt><dd>{handoff.reason}</dd><dt>질문 요약</dt><dd>{handoff.summary}</dd></dl> : <p>인계된 정보가 없어요.</p>}</section>
  </aside>;
}

export function Inbox({ api, name }: { api: AdminApi; name: string }) {
  const [selected, setSelected] = useState<string>();
  const [preview, setPreview] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/support/conversations", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, 2000);
  const rows = resource.kind === "ready" ? resource.data.items : [];
  const id = rows.find((row) => row.id === selected)?.id ?? rows[0]?.id;
  return <>
    <PageTitle title="상담함" summary="챗봇이 넘긴 상담을 확인하고 고객에게 답장하세요."><div className="ops-page-actions">
      <button className="ops-button" disabled={!id} onClick={() => setPreview(true)}>사용자 미리보기 <ArrowUpRight size={15} aria-hidden /></button>
      <a className="ops-button" href="/" target="_blank" rel="noopener">서비스 앱 상담 열기 <ArrowUpRight size={15} aria-hidden /></a>
    </div></PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <>
      {resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      <div className="ops-inbox ops-card">
        <section className="ops-inbox-list" aria-label="전체 상담">
          <h2><InboxIcon size={17} aria-hidden /> 전체 상담 <span className="ops-count">{rows.length}</span></h2>
          {rows.map((row) => <button key={row.id} aria-current={row.id === id ? "true" : undefined} onClick={() => setSelected(row.id)}>
            <span><strong>{row.customer} <span>#{row.id}</span></strong><time dateTime={row.updatedAt}>{clock(row.updatedAt)}</time></span>
            <span>{row.topic}</span><Status row={row} />
          </button>)}
        </section>
        {id ? <Thread key={id} id={id} api={api} name={name} onChange={refresh} preview={preview} closePreview={() => setPreview(false)} />
          : <p className="ops-notice">아직 접수된 상담이 없어요.</p>}
      </div>
    </>}
  </>;
}

function Thread({ id, api, name, onChange, preview, closePreview }: {
  id: string; api: AdminApi; name: string; onChange: () => void; preview: boolean; closePreview: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const params = { path: { conversationId: id } };
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/support/conversations/{conversationId}", {
    params: { path: { conversationId: id } }, signal,
  })), [api, id]);
  const { resource, refresh } = useAdminData(load, 2000);
  const conversation = resource.kind === "ready" ? resource.data.conversation : null;
  const lastMessage = resource.kind === "ready" ? resource.data.messages.at(-1)?.id : undefined;
  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (log.current && following.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lastMessage, conversation?.status]);

  async function mutate(action: "assign" | "reply" | "resolve") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const options = { params, signal: controller.signal };
    try {
      if (action === "assign") readAdmin(await api.PUT("/admin/support/conversations/{conversationId}/assignment", options));
      if (action === "resolve") readAdmin(await api.PUT("/admin/support/conversations/{conversationId}/resolution", options));
      if (action === "reply") {
        readAdmin(await api.POST("/admin/support/conversations/{conversationId}/messages", { ...options, body: { text: text.trim() } }));
        if (!controller.signal.aborted) setText("");
      }
      following.current = true;
    } catch {
      if (!controller.signal.aborted) setError("요청을 처리하지 못했어요. 상담 상태를 확인하고 다시 시도해 주세요.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { refresh(); onChange(); setBusy(false); }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim()) void mutate("reply");
  }

  if (resource.kind !== "ready") return <LoadNotice kind={resource.kind} refresh={refresh} />;
  const row = resource.data.conversation;
  const assigned = row.status === "ASSIGNED" && row.agent === name;
  return <>
    <section className="ops-thread" aria-label={`대화 #${id}`}>
      <header><h2>대화 #{id}</h2><Status row={row} />
        {row.status === "WAITING_AGENT" && <button className="ops-button ops-primary" disabled={busy} onClick={() => void mutate("assign")}><UserRoundPlus size={16} aria-hidden /> 배정받기</button>}
        {assigned && <button className="ops-button" disabled={busy} onClick={() => void mutate("resolve")}><CheckCircle2 size={16} aria-hidden /> 해결로 표시</button>}
      </header>
      <div className="ops-log" role="log" aria-label="상담 메시지" ref={log} tabIndex={0} onScroll={(event) => {
        const node = event.currentTarget;
        following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 35;
      }}><Transcript {...resource.data} /></div>
      {resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      {error && <p className="ops-error" role="alert">{error}</p>}
      <form className="ops-compose" onSubmit={submit}>
        <textarea aria-label="고객에게 답장하기" placeholder={assigned ? "고객에게 답장하기" : "상담을 배정받으면 답장을 보낼 수 있어요."}
          value={text} onChange={(event) => setText(event.target.value)} disabled={!assigned || busy} rows={2} maxLength={2000} />
        <button className="ops-button" aria-label="답장 보내기" disabled={!assigned || busy || !text.trim()}><Send size={17} /></button>
      </form>
    </section><Customer row={row} />
    {preview && <Drawer title={`사용자 미리보기 · 대화 #${id}`} close={closePreview}><div className="ops-preview"><Transcript {...resource.data} /></div></Drawer>}
  </>;
}
