import { ArrowLeft, BedDouble, Check, Clock3, CreditCard } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { components } from "../../api/schema";
import { Button, Modal } from "../../common/ui";
import { CapacityNotice, retryAtCapacity, useRequestScope, useSecondsUntil, wait, type RunRequest } from "./booking-retry";
import { CheckoutSteps } from "./CheckoutSteps";
import { bookingApi, checkoutPath, dateLabel, requestData, RequestFailure, reservationPath, useBookingData, won } from "./data";
import { openTossPayment, returnedPayment } from "./toss-payment";
import { lodgingDemoId } from "../lodging-demo";
import "./checkout.css";

type LodgingReservation = components["schemas"]["LodgingReservation"];
type Payment = components["schemas"]["LodgingPayment"];
type PaymentConfirmation = components["schemas"]["LodgingPaymentConfirmation"];
type Step = Parameters<typeof CheckoutSteps>[0]["current"];
export type DemoOutcome = "success" | "declined" | "unknown";

const fallback = "예약 정보를 불러오지 못했어요. 다시 시도해 주세요.";
const loadCart = async (signal: AbortSignal, run: RunRequest) => requestData(await run(() => bookingApi.GET("/cart/items", { signal })), "");
const steps: Record<LodgingReservation["status"], Step> = {
  PAYMENT_PENDING: "객실 확정", CONFIRMING: "결제 확인 중", CONFIRMED: "완료", EXPIRED: "객실 확정", CANCELLED: "완료",
};

function CheckoutSummary({ reservation }: { reservation: LodgingReservation }) {
  const { selection, title, detail, amount } = reservation;
  const nights = (Date.parse(selection.checkOut) - Date.parse(selection.checkIn)) / 86_400_000;
  return <section className="checkout-summary">
    <h2><BedDouble size={20} aria-hidden /> 예약 요약</h2>
    <strong className="checkout-property">{title}</strong>
    <dl>
      <div><dt>객실</dt><dd>{detail}</dd></div>
      <div><dt>숙박</dt><dd>{dateLabel(selection.checkIn)} ~ {dateLabel(selection.checkOut)} <small>({nights}박)</small></dd></div>
      <div><dt>인원</dt><dd>{selection.guests}명</dd></div>
      {reservation.guestName && <div><dt>투숙자</dt><dd>{reservation.guestName}</dd></div>}
      <div className="checkout-total"><dt>총 결제 금액</dt><dd>{won(amount)}</dd></div>
    </dl>
  </section>;
}

export function HoldClock({ until, seats = false }: { until: number; seats?: boolean }) {
  const seconds = useSecondsUntil(until);
  const label = [Math.floor(seconds / 60), seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");
  return <div className="checkout-hold" data-warning={seconds <= 60}>
    <div><Clock3 size={19} aria-hidden /><strong>결제까지 남은 시간</strong></div>
    <p className="checkout-countdown" role="timer" aria-label="결제까지 남은 시간">{label}</p>
    <p role="status">{seconds === 0 ? "예약 상태를 확인하고 있어요."
      : seconds <= 60 ? "1분도 남지 않았어요. 지금 결제를 완료해 주세요."
      : seats ? "시간 안에 결제할 수 있도록 좌석을 잡아 뒀어요." : "시간 안에 결제할 수 있도록 객실을 잡아 뒀어요."}</p>
  </div>;
}

export function PaymentWindow({ payment, close, onPay }: { payment: Payment; close: () => void; onPay: (outcome: DemoOutcome) => void }) {
  const [outcome, setOutcome] = useState<DemoOutcome>("success");
  return <Modal open title="테스트 결제" onClose={close} footer={<div className="checkout-actions">
    <Button variant="secondary" onClick={close}>돌아가기</Button><Button onClick={() => onPay(outcome)}>결제 요청</Button>
  </div>}>
    <div className="checkout-payment-window">
      <p>토스 결제 흐름을 체험할 수 있어요. 실제 결제는 발생하지 않아요.</p>
      <dl><div><dt>주문명</dt><dd>{payment.orderName}</dd></div>
        <div><dt>결제 금액</dt><dd>{won(payment.amount)}</dd></div></dl>
      <label>결제 결과
        <select value={outcome} onChange={(event) => {
          const value = event.target.value;
          setOutcome(value === "declined" || value === "unknown" ? value : "success");
        }}>
          <option value="success">성공</option>
          <option value="declined">실패 · 카드 거절</option>
          <option value="unknown">결과 불명 · 자동 확인</option>
        </select>
      </label>
    </div>
  </Modal>;
}

function Confirmed({ id }: { id: string }) {
  const { result } = useBookingData(loadCart);
  return <>
    <span className="service-symbol checkout-symbol"><Check size={23} aria-hidden /></span>
    <p>결제를 확인하고 객실 예약을 확정했어요.</p>
    <p className="checkout-reservation-id">예약 번호 <strong>{id}</strong></p>
    <div className="checkout-actions">
      {result.state === "ready" && result.data.items.some((item) => !item.past)
        && <Link className="ui-button" data-variant="primary" to="/cart">다음 항목 예약하기</Link>}
      <Link className="ui-button" data-variant="secondary" to={reservationPath(id)}>내 예약 보기</Link>
    </div>
  </>;
}

async function readReservation(id: string, signal: AbortSignal, run: RunRequest) {
  return requestData(await run(() => bookingApi.GET("/lodging/reservations/{id}", {
    params: { path: { id } }, signal,
  })), fallback);
}

async function confirmPayment(
  reservation: LodgingReservation, body: PaymentConfirmation, signal: AbortSignal, run: RunRequest,
) {
  const response = await run(() => bookingApi.POST("/lodging/payments/confirm", { body, signal })).catch(async (error: unknown) => {
    if (signal.aborted) throw error;
    const current = await readReservation(reservation.id, signal, run);
    if (current.status === "PAYMENT_PENDING") throw error;
    return { data: current, error: undefined };
  });
  if (response.data) return response.data;
  if (response.error?.code === "PAYMENT_UNKNOWN" || response.error?.code === "HOLD_EXPIRED" || response.response.status >= 500) {
    const current = await readReservation(reservation.id, signal, run);
    if (current.status !== "PAYMENT_PENDING" || response.error?.code === "HOLD_EXPIRED") return current;
    throw new Error(fallback);
  }
  if (response.response.status === 429) return requestData(response, fallback);
  throw new RequestFailure(response.response.status, response.error?.code === "PAYMENT_DECLINED"
    ? "결제가 거절됐어요. 다른 결제 수단으로 다시 시도할 수 있어요."
    : "결제를 완료하지 못했어요. 예약 정보와 금액을 다시 확인해 주세요.");
}

function Checkout({ id }: { id: string }) {
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const callback = useRef(query);
  const [reservation, setReservation] = useState<LodgingReservation>();
  const [name, setName] = useState("");
  const [payment, setPayment] = useState<Payment>();
  const [windowOpen, setWindowOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryAt, setRetryAt] = useState<number>();
  const [revision, setRevision] = useState(0);
  const scope = useRequestScope();
  const title = useRef<HTMLHeadingElement>(null);
  const expires = reservation?.status === "PAYMENT_PENDING" ? Date.parse(reservation.holdExpiresAt) : undefined;
  const status = reservation?.status;
  const pendingPayment = reservation?.status === "PAYMENT_PENDING" && Boolean(reservation.guestName);
  const heading = reservation && (reservation.status === "EXPIRED" ? "홀드 만료"
    : reservation.status === "CANCELLED" ? "예약 취소됨"
    : reservation.status === "CONFIRMED" ? "예약 완료"
    : pendingPayment ? "결제" : steps[reservation.status]);
  const clearQuery = useEffectEvent(() => {
    callback.current = new URLSearchParams();
    void navigate(checkoutPath(id), { replace: true });
  });

  useEffect(() => { if (heading && retryAt === undefined) title.current?.focus({ preventScroll: true }); }, [heading, retryAt]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const run: RunRequest = (request) => retryAtCapacity(request, signal, setRetryAt);
    setError("");
    async function load() {
      const current = await readReservation(id, signal, run);
      if (signal.aborted) return;
      setName(current.guestName ?? "");
      const query = callback.current;
      if (!query.has("paymentKey") && !query.has("payment")) {
        setReservation(current);
        return;
      }
      if (current.status !== "PAYMENT_PENDING") {
        setReservation(current);
        clearQuery();
        return;
      }
      const returned = returnedPayment(query, current, "lodging");
      if (!returned || query.get("payment") === "failed") {
        setReservation(current);
        setError("결제 인증을 완료하지 못했어요. 결제를 다시 시도해 주세요.");
        clearQuery();
        return;
      }
      try {
        const confirmed = await confirmPayment(current, returned, signal, run);
        if (!signal.aborted) { setReservation(confirmed); clearQuery(); }
      } catch (failure) {
        if (signal.aborted) return;
        setReservation(current);
        setError(failure instanceof RequestFailure ? failure.message : fallback);
        if (failure instanceof RequestFailure && failure.status < 500 && failure.status !== 429) clearQuery();
      }
    }
    void load().catch((failure: unknown) => {
      if (!signal.aborted) setError(failure instanceof RequestFailure ? failure.message : fallback);
    });
    return () => controller.abort();
  }, [id, revision]);

  useEffect(() => {
    if (busy || (status !== "CONFIRMING" && expires === undefined)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run: RunRequest = (request) => retryAtCapacity(request, signal, setRetryAt);
    async function poll() {
      if (expires !== undefined) await wait(Math.max(1_000, expires - Date.now()), signal);
      let delay = 2_000;
      while (!signal.aborted) {
        if (status === "CONFIRMING" || delay > 2_000) await wait(delay, signal);
        try {
          const updated = await readReservation(id, signal, run);
          if (signal.aborted) return;
          setReservation(updated);
          setError((message) => message === fallback && status === "CONFIRMING" ? "" : message);
          if (updated.status !== status || status === "PAYMENT_PENDING" && Date.parse(updated.holdExpiresAt) > Date.now()) return;
          delay = status === "CONFIRMING" ? 2_000 : 4_000;
        } catch {
          if (signal.aborted) return;
          setError(fallback);
          delay = Math.min(delay * 2, 10_000);
        }
      }
    }
    void poll().catch(() => { if (!signal.aborted) setError(fallback); });
    return () => controller.abort();
  }, [busy, expires, id, status]);

  function act(work: (run: RunRequest, signal: AbortSignal) => Promise<void>) {
    const { signal } = scope.current;
    const run: RunRequest = (request) => retryAtCapacity(request, signal, setRetryAt);
    setError("");
    setBusy(true);
    void work(run, signal).catch((failure: unknown) => {
      if (!signal.aborted) setError(failure instanceof RequestFailure ? failure.message : "요청을 처리하지 못했어요. 다시 시도해 주세요.");
    }).finally(() => {
      if (!signal.aborted) setBusy(false);
    });
  }

  function prepare(openWindow = false) {
    if (!reservation) return;
    const testOnly = reservation.selection.lodgingId === lodgingDemoId;
    act(async (run, signal) => {
      const guestName = name.trim();
      if (!guestName) throw new RequestFailure(400, "투숙자 이름을 입력해 주세요.");
      const prepared = await run(() => bookingApi.POST("/lodging/reservations/{id}/payment", {
        params: { path: { id } }, body: { guestName }, signal,
      }));
      if (testOnly && prepared.error?.code === "PAYMENT_NOT_AVAILABLE") {
        throw new RequestFailure(409, "데모 결제에는 테스트 결제 설정이 필요해요.");
      }
      if (prepared.error?.code === "HOLD_EXPIRED" || prepared.error?.code === "PAYMENT_NOT_AVAILABLE") {
        setReservation(await readReservation(id, signal, run));
        return;
      }
      const order = requestData(prepared, "결제를 준비하지 못했어요. 투숙자 이름을 확인해 주세요.");
      if (signal.aborted) return;
      setReservation({ ...reservation, guestName });
      setPayment(order);
      if (!openWindow) return;
      if (order.demo) setWindowOpen(true);
      else await openTossPayment(order, checkoutPath(id), testOnly).catch(() => {
        throw new RequestFailure(502, "테스트 결제창을 열지 못했어요. 다시 시도해 주세요.");
      });
    });
  }

  function simulate(outcome: DemoOutcome) {
    if (!reservation || !payment) return;
    setWindowOpen(false);
    act(async (run, signal) => {
      const { orderId, amount } = payment;
      const confirmed = await confirmPayment(reservation, { orderId, amount, paymentKey: "demo-" + outcome }, signal, run);
      if (!signal.aborted) setReservation(confirmed);
    });
  }

  const refresh = () => setRevision((value) => value + 1);
  return <section className="booking-page checkout-page">
    <Link className="booking-back service-text-link" to="/cart"><ArrowLeft size={16} aria-hidden />장바구니로 돌아가기</Link>
    <CheckoutSteps current={pendingPayment ? "결제" : reservation ? steps[reservation.status] : "객실 확정"} />
    {retryAt !== undefined ? <CapacityNotice retryAt={retryAt} />
      : !reservation ? <>
        <h1>숙소 예약</h1>
        {error ? <p role="alert">{error} <Button variant="secondary" onClick={refresh}>다시 시도</Button></p>
          : <p role="status">예약 정보를 불러오고 있어요.</p>}
      </> : <>
        <h1 tabIndex={-1} ref={title}>{heading}</h1>
        <div className="checkout-grid">
          <section className="checkout-body">
            {reservation.status === "PAYMENT_PENDING" && expires !== undefined && <>
              <HoldClock until={expires} />
              {pendingPayment ? <>
                <p>예약 내역과 결제 금액을 확인하고 테스트 결제를 진행해 주세요.</p>
                <div className="checkout-actions">
                  <Button disabled={busy || callback.current.has("paymentKey")} onClick={() => prepare(true)}><CreditCard size={16} aria-hidden />테스트 결제창 열기</Button>
                </div>
              </> : <form className="checkout-guest" onSubmit={(event) => { event.preventDefault(); prepare(); }}>
                <label>투숙자 이름<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={80} required /></label>
                <div className="checkout-actions"><Button type="submit" disabled={busy}>결제로 계속</Button></div>
              </form>}
            </>}
            {reservation.status === "CONFIRMING" && <>
              <span className="service-symbol checkout-symbol"><Clock3 size={23} aria-hidden /></span>
              <p role="status">결제 결과를 확인하고 있어요. 자리는 유지돼요</p>
              <p className="checkout-note">확인이 끝나면 이 화면에서 결과를 보여 드려요.</p>
            </>}
            {reservation.status === "CONFIRMED" && <Confirmed id={id} />}
            {reservation.status === "EXPIRED" && <>
              <p>결제 시간이 지나 예약이 풀렸어요.</p>
              <div className="checkout-actions">
                <Link className="ui-button" data-variant="primary" to={"/?lodgingId=" + encodeURIComponent(reservation.selection.lodgingId)}>다시 찾기</Link>
              </div>
            </>}
            {reservation.status === "CANCELLED" && <Link className="service-text-link" to={reservationPath(id)}>내 예약 보기</Link>}
            {error && <p className="booking-error" role="alert">{error}
              {error === fallback && <> <Button variant="secondary" onClick={refresh}>다시 시도</Button></>}
            </p>}
          </section>
          <CheckoutSummary reservation={reservation} />
        </div>
        {windowOpen && payment && reservation.status === "PAYMENT_PENDING"
          && <PaymentWindow payment={payment} close={() => setWindowOpen(false)} onPay={simulate} />}
      </>}
  </section>;
}

export function CheckoutPage() {
  const { reservationId = "" } = useParams();
  return <Checkout key={reservationId} id={reservationId} />;
}
