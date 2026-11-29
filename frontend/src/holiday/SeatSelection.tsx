import { ScreenTitle } from "./ScreenTitle";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Clock3 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { authSession } from "../common/auth/session";
import { Button } from "../common/ui/controls";
import { Countdown } from "../common/ui/indicators";
import { Modal } from "../common/ui/overlays";
import { mockEnabled } from "../mocks";
import { openTossPayment } from "../service/bookings/toss-payment";
import { bookingApi, bookingHeaders, returnToEntry, type BookingAccess } from "./booking-api";
import { clock, dayLabel, number, type Failure, type Hold, type Seat, type SeatMap as SeatMapData, type SeatReference, type Trip } from "./data";
import { SeatMap } from "./SeatMap";
import { clearCheckout, saveCheckout } from "./payment-session";

type Resource = { kind: "loading" } | { kind: "error" } | { kind: "ready"; map: SeatMapData; stale: boolean };

export default function SeatSelection({ access, trip, maxSeats, back, fail, requireSignIn }: {
  access: BookingAccess; trip: Trip; maxSeats: number; back: () => void; fail: (failure: Failure) => void; requireSignIn: () => void;
}) {
  const [resource, setResource] = useState<Resource>({ kind: "loading" });
  const [coachNumber, setCoachNumber] = useState(1);
  const [hold, setHold] = useState<Hold>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkout, setCheckout] = useState(false);
  const [revision, setRevision] = useState(0);
  const writing = useRef<AbortController | null>(null);
  const writeRevision = useRef(0);
  const { eventId, admission, windowId } = access;
  const tripId = trip.id;
  const params = { path: { eventId, tripId }, header: bookingHeaders(access) };

  const load = useCallback(async (signal: AbortSignal) => {
    const currentRevision = writeRevision.current;
    try {
      const { data, error: problem } = await bookingApi.GET("/holiday/events/{eventId}/trips/{tripId}/seats", {
        params: { path: { eventId, tripId }, header: bookingHeaders({ eventId, admission, windowId }) }, signal,
      });
      if (signal.aborted || currentRevision !== writeRevision.current) return;
      if (returnToEntry(problem?.code, fail, requireSignIn)) return;
      if (problem?.code === "SOLD_OUT") { fail("sold-out"); return; }
      if (data) { setResource({ kind: "ready", map: data, stale: false }); return; }
    } catch { if (signal.aborted || currentRevision !== writeRevision.current) return; }
    setResource((current) => current.kind === "ready" ? { ...current, stale: true } : { kind: "error" });
  }, [admission, eventId, fail, requireSignIn, tripId, windowId]);

  useEffect(() => {
    const controller = new AbortController();
    let timeout: number | undefined;
    async function poll() {
      if (!writing.current) await load(controller.signal);
      if (!controller.signal.aborted) timeout = window.setTimeout(poll, 5000);
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [load, revision]);
  useEffect(() => () => writing.current?.abort(), []);

  const expireHold = useCallback(() => {
    setHold(undefined);
    setCheckout(false);
    setError("좌석 확보 시간이 지났어요. 다시 선택해 주세요.");
    setRevision((value) => value + 1);
  }, []);

  async function change(seats: SeatReference[], leave = false) {
    if (writing.current) return;
    if (seats.length > maxSeats) { setError(`최대 ${maxSeats}매까지 선택할 수 있어요.`); return; }
    writeRevision.current += 1;
    const controller = new AbortController();
    writing.current = controller;
    setBusy(true);
    setError("");
    const options = { params, signal: controller.signal };
    try {
      const result = seats.length ? await bookingApi.PUT("/holiday/events/{eventId}/trips/{tripId}/hold", { ...options, body: { seats } })
        : await bookingApi.DELETE("/holiday/events/{eventId}/trips/{tripId}/hold", options);
      if (controller.signal.aborted) return;
      const code = result.error?.code;
      if (returnToEntry(code, fail, requireSignIn)) return;
      if (!result.response.ok) {
        setError(code === "SOLD_OUT" ? "다른 사람이 먼저 선택한 좌석이 있어요. 좌석을 다시 확인해 주세요."
          : code === "SEAT_LIMIT_EXCEEDED" ? `최대 ${maxSeats}매까지 선택할 수 있어요.` : "좌석을 변경하지 못했어요. 다시 시도해 주세요.");
        return;
      }
      if (leave) { back(); return; }
      if (result.data && Date.parse(result.data.expiresAt) <= Date.now()) expireHold();
      else setHold(result.data);
    } catch {
      if (!controller.signal.aborted) setError("좌석을 변경하지 못했어요. 연결 상태를 확인해 주세요.");
    } finally {
      writing.current = null;
      if (!controller.signal.aborted) { setBusy(false); setRevision((value) => value + 1); }
    }
  }

  const seats = hold?.seats ?? [];
  const coaches = resource.kind === "ready" ? resource.map.coaches : [];
  const coach = coaches.find((row) => row.number === coachNumber) ?? coaches[0];
  const ownSeats = new Set(seats.filter((row) => row.coach === coach?.number).map((row) => row.seatId));
  const bus = trip.mode === "BUS";

  function toggle(seat: Seat) {
    if (!coach) return;
    const target = { coach: coach.number, seatId: seat.id };
    const next = ownSeats.has(seat.id) ? seats.filter((row) => row.coach !== target.coach || row.seatId !== target.seatId) : [...seats, target];
    void change(next);
  }

  function goBack() { if (hold) void change([], true); else back(); }
  async function pay() {
    if (!hold || busy) return;
    if (Date.now() >= Date.parse(hold.expiresAt)) { expireHold(); return; }
    if (mockEnabled) { setCheckout(true); return; }
    const member = authSession.getMember();
    if (!member) { requireSignIn(); return; }
    const controller = new AbortController();
    writing.current = controller;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      const { data, error: problem } = await bookingApi.POST("/holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment", {
        params: { ...params, path: { ...params.path, holdId: hold.id } }, signal: controller.signal,
      });
      if (controller.signal.aborted || returnToEntry(problem?.code, fail, requireSignIn)) return;
      if (problem?.code === "HOLD_EXPIRED") { expireHold(); return; }
      if (!data || data.orderId !== `transport-${hold.id}` || authSession.getMember()?.id !== member.id) {
        throw new Error("결제를 준비하지 못했어요.");
      }
      saveCheckout({ eventId, tripId, holdId: hold.id, windowId, admission: admission.token, amount: data.amount, memberId: member.id });
      saved = true;
      await openTossPayment(data, `/holiday/${encodeURIComponent(eventId)}/payment-return`);
    } catch {
      if (saved) clearCheckout(eventId, hold.id);
      if (!controller.signal.aborted) setError("결제창을 열지 못했어요. 좌석과 연결 상태를 확인해 주세요.");
    } finally {
      writing.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="holiday-selection">
    <section className="holiday-card holiday-selection-head">
      <div><button type="button" className="holiday-back" disabled={busy} onClick={goBack}><ArrowLeft size={15} aria-hidden /> 운행편 목록</button>
        <ScreenTitle>좌석 선택</ScreenTitle><p><strong>{trip.vehicle}</strong> {dayLabel(trip.departureAt)} · {trip.from} {clock(trip.departureAt)} → {trip.to} {clock(trip.arrivalAt)}</p></div>
      <div className="holiday-timer"><small><Clock3 size={14} aria-hidden /> 좌석 홀드 남은 시간</small>
        {hold ? <Countdown endsAt={Date.parse(hold.expiresAt)} label="좌석 홀드 남은 시간" onExpire={expireHold} />
          : <><strong>–:––</strong><small>좌석을 선택하면 시작돼요</small></>}</div>
    </section>
    <div className="holiday-seat-grid">
      <section className="holiday-card holiday-seat-card">
        <header><h2>{bus ? "버스 좌석 배치도" : "호차 및 좌석 배치도"}</h2>{coach && <span className="holiday-tag">{
          coach.layout === "BUS_1_2" ? `${coach.seats.length}인승 우등` : coach.layout === "BUS_2_2" ? "일반 버스" : coach.layout === "RAIL_2_1" ? "특실 2-1" : "일반실"
        }</span>}</header>
        {resource.kind === "loading" && <p role="status">좌석 배치도를 불러오는 중이에요.</p>}
        {resource.kind === "error" && <div className="holiday-error" role="alert">좌석 배치도를 불러오지 못했어요. <Button variant="secondary" onClick={() => setRevision((value) => value + 1)}>다시 시도</Button></div>}
        {resource.kind === "ready" && resource.stale && <p className="holiday-error" role="status">최근 좌석 정보를 확인 중이에요.</p>}
        {!bus && coaches.length > 0 && <div className="holiday-coaches" role="group" aria-label="호차 선택">{coaches.map((row) =>
          <button key={row.number} type="button" aria-label={`${row.number}호차 ${row.remaining}석`} aria-pressed={coach?.number === row.number} onClick={() => setCoachNumber(row.number)}>
            <strong>{row.number}호차</strong>{row.layout === "RAIL_2_1" && <span>특실</span>}<small>{row.remaining}석</small>
          </button>)}</div>}
        {coach && <SeatMap coach={coach} busy={busy} ownSeats={ownSeats} select={toggle} />}
      </section>
      <section className="holiday-card holiday-selected">
        <header><h2>선택한 좌석</h2><span className="holiday-tag" aria-live="polite">{seats.length} / {maxSeats}매</span></header>
        {seats.length ? <ul>{seats.map((seat) => <li key={`${seat.coach}/${seat.seatId}`} className="holiday-tag"><Check size={12} aria-hidden />{bus ? `${seat.seatId}번` : `${seat.coach}호차 ${seat.seatId}`}</li>)}</ul>
          : <p>배치도에서 좌석을 선택해 주세요.</p>}
        <dl><dt>예상 결제 금액</dt><dd>{number.format(seats.reduce((sum, seat) => sum + (coaches.find((row) => row.number === seat.coach)?.fare ?? trip.fare), 0))}원</dd></dl>
        {error && <p className="holiday-warning" role="alert"><AlertTriangle size={16} aria-hidden />{error}</p>}
        <Button disabled={!hold || busy} onClick={pay}>결제하기 <ArrowRight size={16} aria-hidden /></Button>
      </section>
    </div>
    {checkout && <Modal open title="결제 안내" onClose={() => setCheckout(false)}>
      <p>이 모드에서는 좌석 선택까지 체험할 수 있어요.</p>
    </Modal>}
  </div>;
}
