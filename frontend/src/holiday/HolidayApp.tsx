import type { DemoTarget } from "./DemoPanel";
import { ScreenTitle } from "./ScreenTitle";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { publishQueuePresence, queueFingerprint } from "../common/holiday-queue-presence";
import { Button } from "../common/ui/controls";
import type { Admission, Failure, HolidayEvent, Member, Ticket } from "./data";
import { readEvent, requestQueueTicket } from "./entry-api";
import { EventScreen } from "./EventScreen";
import { LightIcon } from "./LightIcon";

const EntryLogin = lazy(() => import("./EntryLogin"));
const QueueScreen = lazy(() => import("./QueueScreen"));
const ExceptionPage = lazy(() => import("./ExceptionPage"));
const mockMode = import.meta.env.DEV && import.meta.env.MODE !== "production" && import.meta.env.VITE_USE_MOCK === "true";
const Booking = (mockMode || import.meta.env.VITE_HOLIDAY_BOOKING === "true") ? lazy(() => import("./Booking")) : null;
const DemoPanel = mockMode ? lazy(() => import("./DemoPanel")) : null;

type Entry = { ticketId: string; admission: Admission; windowId: string };
type Screen = { kind: "event" } | { kind: "queue"; ticket: Ticket; rejoined: boolean } | ({ kind: "admitted" } & Entry)
  | ({ kind: "booking"; member: Member } & Entry) | { kind: "exception"; failure: Failure };
type EventResource = { kind: "loading" } | { kind: "error" } | { kind: "ready"; event: HolidayEvent };

function Brand() {
  return <a href="/" className="holiday-brand" aria-label="Tourist 서비스 메인으로"><span><LightIcon name="waves" size={20} /></span><strong>Tourist</strong><small>데모 서비스</small></a>;
}

export function HolidayApp() {
  const eventId = /^\/holiday\/([^/]+)/.exec(window.location.pathname)?.[1] ?? "seollal";
  const waitingKey = "tourist-queue-" + eventId;
  const [resource, setResource] = useState<EventResource>({ kind: "loading" });
  const [version, setVersion] = useState(0);
  const [screen, setScreen] = useState<Screen>({ kind: "event" });
  const [demoTarget, setDemoTarget] = useState<DemoTarget>();
  const activeDemo = DemoPanel ? demoTarget : undefined;
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    let retry: number | undefined;
    async function load() {
      try {
        const data = await readEvent(eventId, controller.signal);
        if (controller.signal.aborted) return;
        setResource(data ? { kind: "ready", event: data } : { kind: "error" });
        if (data?.status === "UPCOMING" && Date.now() >= Date.parse(data.opensAt)) retry = window.setTimeout(load, 2000);
      } catch {
        if (!controller.signal.aborted) setResource({ kind: "error" });
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(retry); };
  }, [eventId, version]);

  const ticketId = screen.kind === "queue" ? screen.ticket.id : screen.kind === "admitted" || screen.kind === "booking" ? screen.ticketId : null;
  useEffect(() => {
    if (!ticketId || typeof BroadcastChannel === "undefined" || !crypto.subtle) return;
    let current = true;
    let remove: (() => void) | undefined;
    void queueFingerprint(ticketId).then((fingerprint) => {
      if (current) remove = publishQueuePresence(fingerprint);
    });
    function leave() { current = false; remove?.(); remove = undefined; }
    window.addEventListener("pagehide", leave, { once: true });
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [ticketId]);

  const fail = useCallback((failure: Failure) => { setError(""); setScreen({ kind: "exception", failure }); }, []);
  const admit = useCallback((ticket: Ticket, admission: Admission) => {
    sessionStorage.removeItem(waitingKey);
    setScreen({ kind: "admitted", ticketId: ticket.id, admission, windowId: crypto.randomUUID() });
  }, [waitingKey]);
  const signIn = useCallback((member: Member) => {
    setScreen((current) => current.kind === "admitted" ? { ...current, kind: "booking", member } : current);
  }, []);
  const signInAgain = useCallback(() => {
    setScreen((current) => current.kind === "booking" ? { kind: "admitted", ticketId: current.ticketId,
      admission: current.admission, windowId: current.windowId } : current);
  }, []);

  async function join(target?: DemoTarget) {
    if (joining) return;
    if (DemoPanel) setDemoTarget(target);
    setJoining(true);
    setError("");
    try {
      const result = await requestQueueTicket(eventId);
      if (result.kind === "joined") {
        const rejoined = sessionStorage.getItem(waitingKey) !== null || screen.kind === "exception" && screen.failure === "expired";
        sessionStorage.setItem(waitingKey, "1");
        setScreen({ kind: "queue", ticket: result.ticket, rejoined });
      }
      else if (result.kind === "not-open") {
        setError("예매가 아직 열리지 않았어요.");
        setScreen({ kind: "event" });
        refresh();
      } else setError("줄을 서지 못했어요. 잠시 후 다시 시도해 주세요.");
    } catch {
      setError("줄을 서지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.");
    } finally { setJoining(false); }
  }

  const stage = screen.kind === "queue" ? "대기 중" : screen.kind === "admitted" ? "입장 및 로그인"
    : screen.kind === "booking" ? (Booking ? "운행편 및 좌석" : "로그인 완료") : "행사 안내";
  const event = resource.kind === "ready" ? resource.event : undefined;
  return <div className="holiday-shell">
    <header className="holiday-header"><Brand /><a href="/" className="holiday-service-link"><LightIcon name="back" size={15} /> 서비스 앱으로 돌아가기</a></header>
    <div className="holiday-path"><span>명절 특별 예매</span><span aria-hidden>/</span><strong>{stage}</strong>
      {screen.kind === "booking" && <span className="holiday-account">{screen.member.kind === "trial" ? "체험 계정" : screen.member.displayName}</span>}</div>
    <div className="holiday-page">
      <Suspense fallback={<p className="holiday-card holiday-notice" role="status">화면을 불러오는 중이에요.</p>}>
        {screen.kind === "event" && (event ? <EventScreen event={event} joining={joining} join={() => void join()} onOpening={refresh} error={error} />
          : <section className="holiday-card holiday-notice">{resource.kind === "loading" ? <p role="status">행사를 불러오는 중이에요.</p>
            : <><ScreenTitle>예매 정보를 불러오지 못했어요</ScreenTitle><Button onClick={refresh}>다시 시도</Button></>}</section>)}
        {screen.kind === "queue" && <QueueScreen eventId={eventId} ticket={screen.ticket} rejoined={screen.rejoined} onAdmit={admit} onExpire={fail} />}
        {screen.kind === "admitted" && <EntryLogin admission={screen.admission}
          demo={activeDemo} onAuthenticated={signIn} onExpire={() => fail("expired")} />}
        {screen.kind === "booking" && (Booking
          ? <Booking eventId={eventId} admission={screen.admission} windowId={screen.windowId} maxSeats={event?.maxSeats ?? 4}
            demoMode={activeDemo === "seats" ? "RAIL" : activeDemo === "bus" ? "BUS" : undefined} fail={fail} requireSignIn={signInAgain} />
          : <section className="holiday-card holiday-notice">
            <ScreenTitle>로그인했어요</ScreenTitle><p>명절 운행편 조회와 좌석 예매는 준비 중이에요.</p>
          </section>)}
        {screen.kind === "exception" && <ExceptionPage failure={screen.failure} join={() => void join()} joining={joining} error={error} />}
      </Suspense>
    </div>
    {DemoPanel && <Suspense><DemoPanel canJoin={event?.status === "OPEN" && !joining && screen.kind !== "queue"}
      jump={(target) => void join(target)} fail={fail} /></Suspense>}
  </div>;
}
