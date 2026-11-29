import { ScreenTitle } from "./ScreenTitle";
import { useEffect, useState } from "react";
import { holidayApi } from "./api";
import { number, type Admission, type Failure, type Position, type Ticket } from "./data";
import { LightIcon } from "./LightIcon";

const steps = 17;

function QueueArt({ progress }: { progress: number }) {
  const selected = Math.round(progress * (steps - 1));
  return <svg className="holiday-queue-art" viewBox="0 0 680 38" aria-hidden>
    <path d="M24 20h635" stroke="#d1e3d9" strokeWidth="2.5" strokeDasharray="1 8" strokeLinecap="round" />
    {Array.from({ length: steps }, (_, index) => <circle className={index === selected ? "holiday-queue-marker" : undefined}
      key={index} cx={24 + index * 38.4} cy="20" r={index === selected ? 8 : 4.5} fill={index <= selected ? "#176271" : "#a1c4bf"} />)}
    <path d="M658 30V9h12l-4 5 4 5h-12" fill="none" stroke="#176271" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>;
}

const estimate = (seconds: number) => seconds === 0 ? "곧 입장" : `약 ${seconds < 60 ? `${seconds}초` : `${Math.ceil(seconds / 60)}분`}`;

export default function QueueScreen({ eventId, ticket, rejoined, onAdmit, onExpire }: {
  eventId: string; ticket: Ticket; rejoined: boolean; onAdmit: (ticket: Ticket, admission: Admission) => void; onExpire: (failure: Failure) => void;
}) {
  const [position, setPosition] = useState<Position>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    function confirmReload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("beforeunload", confirmReload);
    return () => window.removeEventListener("beforeunload", confirmReload);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let delay = ticket.pollAfterMs;
    const options = { params: { path: { eventId, ticketId: ticket.id } }, signal: controller.signal };
    async function poll() {
      try {
        const { data, error } = await holidayApi.GET("/holiday/events/{eventId}/queue-tickets/{ticketId}", options);
        if (controller.signal.aborted) return;
        if (error?.code === "QUEUE_TICKET_EXPIRED" || error?.code === "QUEUE_TICKET_NOT_FOUND") { onExpire("expired"); return; }
        if (data) {
          setPosition(data);
          setFailed(false);
          delay = data.pollAfterMs;
          if (data.status !== "WAITING") {
            const entry = await holidayApi.POST("/holiday/events/{eventId}/queue-tickets/{ticketId}/admission", options);
            if (controller.signal.aborted) return;
            if (entry.data) { onAdmit(ticket, entry.data); return; }
            const code = entry.error?.code;
            if (code === "QUEUE_TICKET_EXPIRED" || code === "QUEUE_TICKET_NOT_FOUND") { onExpire("expired"); return; }
            setFailed(code !== "NOT_YOUR_TURN");
          }
        } else setFailed(true);
      } catch { if (!controller.signal.aborted) setFailed(true); }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, delay);
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [eventId, onAdmit, onExpire, ticket]);

  const progress = position?.progress ?? 0;
  return <section className="holiday-card holiday-queue">
    <header><span className="holiday-icon"><LightIcon name="people" size={22} /></span><div><ScreenTitle>예매 대기 중이에요</ScreenTitle><p>차례가 되면 입장 화면으로 자동 이동해요.</p></div>
      <span className="holiday-tag" title={position ? `최근 갱신 ${new Date(position.sampledAt).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul" })}` : undefined}>
        <i />{(position?.pollAfterMs ?? ticket.pollAfterMs) / 1000}초마다 갱신</span></header>
    <div className="holiday-rank"><span>내 대기 순번</span><div aria-label="내 대기 순번" aria-live="polite">
      <strong key={position?.position}>{position ? number.format(position.position) : "–"}</strong><b>번째</b></div></div>
    <QueueArt progress={progress} />
    <div className="holiday-queue-progress"><div><span>대기 진행률</span><strong>{Math.floor(progress * 100)}%</strong></div>
      <progress max={1} value={progress} aria-label="대기 진행률" /></div>
    <dl className="holiday-queue-stats">
      <div><dt><LightIcon name="clock" /> 예상 대기 시간</dt><dd>{position ? estimate(position.estimatedSeconds) : "확인 중"}</dd></div>
      <div><dt><LightIcon name="people" /> 내 뒤 대기자</dt><dd>{position ? `${number.format(position.behind)}명` : "확인 중"}</dd></div>
    </dl>
    {rejoined && <p className="holiday-warning" role="status">맨 뒤로 다시 들어왔어요.</p>}
    <p className="holiday-warning"><LightIcon name="warning" size={19} /> 새로고침하거나 창을 닫으면 맨 뒤로 가요</p>
    {failed && <p className="holiday-error" role="status">대기 정보를 갱신하지 못했어요. 다시 연결하고 있어요.</p>}
  </section>;
}
