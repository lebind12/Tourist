import { useCallback, useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { Link, useNavigate } from "react-router";
import type { components } from "../../api/schema";
import { Button } from "../../common/ui";
import { SeatMap } from "../../holiday/SeatMap";
import type { Coach } from "../../holiday/data";
import { CheckoutSteps } from "./CheckoutSteps";
import { HoldClock, PaymentWindow, type DemoOutcome } from "./CheckoutPage";
import { bookingApi, checkoutPath, clockLabel, dateLabel, requestData, requestFailure, reservationPath, transportApi, useBookingData, won } from "./data";
import { clearReturnedPayment, openTossPayment, returnedPayment } from "./toss-payment";
import "../../holiday/booking.css";

type Schemas = components["schemas"];
type Booking = Schemas["TransportBooking"];
type Seat = Schemas["TransportSeatReference"];
type SeatLayout = Schemas["TransportSeatMap"];
type Payment = Schemas["LodgingPayment"];
type Confirmation = Schemas["LodgingPaymentConfirmation"];
const key = ({ carNumber, seatNumber }: Seat) => `${carNumber}:${seatNumber}`;

function layoutFor(snapshot: SeatLayout, car: SeatLayout["layout"]["cars"][number], bus: boolean) {
  const states = new Map(snapshot.states.map((seat) => [key(seat), seat.status]));
  const y: Record<string, number> = {};
  const seats: Coach["seats"] = [];
  for (const row of car.rows) {
    const split = row.seats.findIndex((seat) => seat.column === row.aisle_after) + 1;
    for (const [column, seat] of row.seats.entries()) {
      y[seat.number] = !split ? (row.seats.length === 1 ? 111 : 57 + 130 * column / (row.seats.length - 1))
        : column < split ? (split === 1 ? 92 : 57 + 37 * column)
          : 151 + 36 * (column - split);
      const state = states.get(key({ carNumber: car.number, seatNumber: seat.number }));
      seats.push({ id: seat.number, row: row.number, column, location: seat.window ? "WINDOW" : "AISLE",
        status: state === "available" ? "AVAILABLE" : state === "held" ? "HELD" : "SOLD" });
    }
  }
  const lastRow = Math.max(1, ...car.rows.map((row) => row.number));
  const lastAisle = Math.max(0, ...car.rows.filter((row) => row.aisle_after !== null).map((row) => row.number));
  const width = Math.max(760, 170 + (lastRow - 1) * 63.5);
  const coach: Coach = { number: car.number, layout: bus ? "BUS_1_2" : "RAIL_2_2", remaining: 0, seats };
  return { coach, geometry: { bus, backward: snapshot.layout.direction === "backward", width, spacing: 63.5,
    aisleEnd: lastAisle === 0 ? 0 : lastAisle === lastRow ? width - 89 : 85 + (lastAisle - 1) * 63.5, y } };
}

function SeatPicker({ booking, busy, onHold }: {
  booking: Booking; busy: boolean; onHold: (seats: Seat[]) => void;
}) {
  const [selected, setSelected] = useState<Seat[]>([]);
  const [carNumber, setCarNumber] = useState<number>();
  const { tripId, date, grade, passengers } = booking.selection;
  const load = useCallback(async (signal: AbortSignal) => requestData(await transportApi.GET("/transport/trips/{tripId}/seats", {
    params: { path: { tripId }, query: { date } }, signal,
  }), "좌석 배치도를 불러오지 못했어요."), [tripId, date]);
  const { result, retry } = useBookingData(load);
  if (result.state === "loading") return <p role="status">좌석 배치도를 불러오고 있어요.</p>;
  if (result.state === "error") return <><p role="alert">{result.message}</p><Button onClick={retry}>다시 시도</Button></>;
  const { data } = result;
  const cars = data.layout.cars.filter((car) => car.class.toUpperCase() === grade);
  const car = cars.find((entry) => entry.number === carNumber) ?? cars[0];
  if (!car) return <p role="status">선택한 등급의 좌석 배치가 없어요.</p>;
  const available = new Set(data.states.filter((seat) => seat.status === "available").map(key));
  const picks = selected.filter((seat) => available.has(key(seat)));
  const drawn = layoutFor(data, car, booking.mode === "BUS");
  return <div className="transport-seat-picker">
    <div className="checkout-actions" role="group" aria-label="호차 선택">
      {cars.map((entry) => <Button key={entry.number} variant="secondary" aria-pressed={entry.number === car.number}
        onClick={() => setCarNumber(entry.number)}>{entry.number}호차</Button>)}
    </div>
    <SeatMap {...drawn} busy={busy} ownSeats={new Set(picks.filter((seat) => seat.carNumber === car.number).map((seat) => seat.seatNumber))}
      select={(seat) => {
        const next = { carNumber: car.number, seatNumber: seat.id };
        if (picks.some((item) => key(item) === key(next))) setSelected(picks.filter((item) => key(item) !== key(next)));
        else if (picks.length < passengers) setSelected([...picks, next]);
      }} />
    <p>다른 사람이 먼저 확정한 좌석은 다시 선택해야 해요.</p>
    <p role="status">{picks.length} / {passengers}석 선택</p>
    <div className="checkout-actions"><Button disabled={busy || picks.length !== passengers} onClick={() => onHold(picks)}>
      좌석 확정하고 결제하기
    </Button></div>
  </div>;
}

async function read(id: string, signal: AbortSignal) {
  return requestData(await bookingApi.GET("/transport/reservations/{id}", { params: { path: { id } }, signal }),
    "교통 예약을 불러오지 못했어요.");
}

export default function TransportCheckoutPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const [booking, setBooking] = useState<Booking>();
  const [payment, setPayment] = useState<Payment>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [holidayOnly, setHolidayOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const [alternatives, setAlternatives] = useState<Schemas["TransportAlternative"][]>();
  const [paymentFailed, setPaymentFailed] = useState(false);
  const [alternativesUnavailable, setAlternativesUnavailable] = useState(false);
  const scope = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stage = booking?.status;
  const selection = booking?.selection;
  const findAlternatives = stage === "EXPIRED" || (stage === "PAYMENT_PENDING" && paymentFailed);

  const confirm = async (body: Confirmation, signal: AbortSignal) => {
    try {
      const result = await bookingApi.POST("/transport/payments/confirm", { body, signal });
      if (result.data) return result.data;
      if (result.error?.code === "PAYMENT_UNKNOWN" || result.error?.code === "HOLD_EXPIRED") return read(id, signal);
      throw requestFailure(result, result.error?.code === "PAYMENT_DECLINED"
        ? "결제가 거절됐어요. 다시 결제해 주세요." : "결제 정보를 다시 확인해 주세요.");
    } catch (failure) {
      if (signal.aborted) throw failure;
      const current = await read(id, signal);
      if (current.status !== "PAYMENT_PENDING") return current;
      if (!signal.aborted) setPaymentFailed(true);
      throw failure;
    }
  };

  const restore = useEffectEvent(async (current: Booking, signal: AbortSignal) => {
    const query = new URLSearchParams(window.location.search);
    if (!query.has("paymentKey") && !query.has("payment")) return current;
    const callback = returnedPayment(query, current);
    try {
      if (current.status !== "PAYMENT_PENDING") return current;
      if (!callback || query.get("payment") === "failed") {
        setPaymentFailed(true);
        setError("결제 인증을 완료하지 못했어요. 다시 결제해 주세요.");
        return current;
      }
      return await confirm(callback, signal);
    } catch (failure) {
      if (signal.aborted) throw failure;
      setError(failure instanceof Error ? failure.message : "결제를 확인하지 못했어요.");
      return current;
    } finally {
      if (!signal.aborted) {
        clearReturnedPayment(id);
        void navigate(checkoutPath(id), { replace: true });
      }
    }
  });

  useEffect(() => {
    const abort = new AbortController();
    scope.current = abort;
    void read(id, abort.signal).then((current) => restore(current, abort.signal)).then((current) => {
      if (!abort.signal.aborted) setBooking(current);
    }).catch((failure: unknown) => {
      if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : "예약을 확인하지 못했어요.");
    }).finally(() => { if (!abort.signal.aborted) setReady(true); });
    return () => abort.abort();
  }, [id]);

  useEffect(() => { if (stage) heading.current?.focus({ preventScroll: true }); }, [stage]);
  const expiry = stage === "PAYMENT_PENDING" ? booking?.holdExpiresAt : null;
  useEffect(() => {
    if (stage !== "CONFIRMING" && !expiry) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const next = async () => {
      try {
        const current = await read(id, abort.signal);
        if (!abort.signal.aborted) setBooking(current);
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void next().catch(() => {}), 2500);
      }
    };
    timer = setTimeout(() => void next().catch(() => {}), expiry ? Math.max(0, Date.parse(expiry) - Date.now()) : 2500);
    return () => { abort.abort(); clearTimeout(timer); };
  }, [id, stage, expiry]);

  useEffect(() => {
    if (!findAlternatives || !selection) return;
    const controller = new AbortController();
    const { signal } = controller;
    void transportApi.POST("/transport/alternatives", { body: selection, signal }).then((response) => {
      if (signal.aborted) return;
      const data = requestData(response, "대안을 불러오지 못했어요.");
      setAlternatives(data.items);
      setAlternativesUnavailable(false);
    }).catch(() => {
      if (!signal.aborted) setAlternativesUnavailable(true);
    });
    return () => controller.abort();
  }, [findAlternatives, selection]);

  function act(operation: (signal: AbortSignal) => Promise<void>) {
    const controller = scope.current;
    if (!controller || busy) return;
    const { signal } = controller;
    setBusy(true);
    setError("");
    setHolidayOnly(false);
    void operation(signal).catch((failure: unknown) => {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : "요청을 완료하지 못했어요.");
    }).finally(() => { if (!signal.aborted) setBusy(false); });
  }

  if (!booking) return <section className="booking-page checkout-page">
    {ready ? <p role="alert">{error}</p> : <p role="status">예약 정보를 확인하고 있어요.</p>}
    <Link to="/cart">장바구니</Link>
  </section>;

  const label = {
    SEAT_SELECTION: "좌석 선택", PAYMENT_PENDING: "결제", CONFIRMING: "결제 확인 중",
    CONFIRMED: "예약 완료", EXPIRED: "홀드 만료", CANCELLED: "예약 취소됨",
  }[booking.status];
  const step: ComponentProps<typeof CheckoutSteps>["current"] = booking.status === "EXPIRED" ? "좌석 선택"
    : booking.status === "CONFIRMED" || booking.status === "CANCELLED" ? "완료"
      : booking.status === "SEAT_SELECTION" ? "좌석 선택" : booking.status === "CONFIRMING" ? "결제 확인 중" : "결제";

  function hold(seats: Seat[]) {
    act(async (signal) => {
      const result = await bookingApi.PUT("/transport/reservations/{id}/seats", { params: { path: { id } }, body: { seats }, signal });
      if (signal.aborted) return;
      if (result.error?.code === "SOLD_OUT") {
        setAlternatives(result.error.alternatives?.items ?? []);
        setRevision((value) => value + 1);
        setError("다른 사람이 먼저 선택한 좌석이 있어요. 좌석을 다시 골라 주세요.");
        return;
      }
      if (result.error?.code === "HOLIDAY_ONLY") setHolidayOnly(true);
      if (result.error?.code === "HOLD_EXPIRED") { setBooking(await read(id, signal)); return; }
      setAlternatives(undefined);
      setBooking(requestData(result, "좌석을 확보하지 못했어요."));
    });
  }

  function prepare() {
    act(async (signal) => {
      const result = await bookingApi.POST("/transport/reservations/{id}/payment", { params: { path: { id } }, signal });
      if (signal.aborted) return;
      if (result.error?.code === "HOLIDAY_ONLY") setHolidayOnly(true);
      if (result.error?.code === "HOLD_EXPIRED") { setBooking(await read(id, signal)); return; }
      const order = requestData(result, "결제를 준비하지 못했어요.");
      if (order.demo) setPayment(order);
      else await openTossPayment(id, order, checkoutPath(id)).catch((failure: unknown) => {
        if (!signal.aborted) setPaymentFailed(true);
        throw failure;
      });
    });
  }

  function demoPay(outcome: DemoOutcome) {
    if (!payment) return;
    setPayment(undefined);
    act(async (signal) => setBooking(await confirm({
      orderId: payment.orderId, amount: payment.amount, paymentKey: "demo-" + outcome,
    }, signal)));
  }

  function restart(alternative?: Schemas["TransportAlternative"]) {
    const itemId = booking?.cartItemId;
    if (!itemId) return;
    act(async (signal) => {
      if (alternative) {
        requestData(await bookingApi.PUT("/cart/items/{itemId}", {
          params: { path: { itemId } }, body: { kind: "TRANSPORT", selection: alternative.selection }, signal,
        }), "대안으로 바꾸지 못했어요.");
      }
      const result = await bookingApi.POST("/cart/items/{itemId}/start", { params: { path: { itemId } }, signal });
      if (signal.aborted) return;
      if (result.error?.code === "HOLIDAY_ONLY") setHolidayOnly(true);
      if (result.error?.code === "SOLD_OUT") {
        setAlternatives(result.error.alternatives?.items.filter(
          (option): option is Schemas["TransportAlternative"] => "tripId" in option.selection,
        ) ?? []);
        setError("이 운행편은 매진됐어요. 다른 운행편을 골라 주세요.");
        return;
      }
      void navigate(checkoutPath(requestData(result, "예약을 다시 시작하지 못했어요.").reservationId));
    });
  }

  return <section className="booking-page checkout-page">
    <Link to="/cart" className="service-text-link">장바구니로 돌아가기</Link>
    <h1 ref={heading} tabIndex={-1}>{label}</h1>
    <CheckoutSteps current={step} transport />
    <div className={booking.status === "SEAT_SELECTION" ? undefined : "checkout-grid"}>
      <section className="checkout-body">
        {error && <p role="alert">{error}</p>}
        {holidayOnly && <a className="service-text-link" href="/holiday/seollal">명절 특별 예매 보기</a>}
        {booking.status === "SEAT_SELECTION" && <>
          <p>{booking.title} · {booking.detail} · {dateLabel(booking.startsAt)} {clockLabel(booking.startsAt)}</p>
          <SeatPicker key={revision} booking={booking} busy={busy} onHold={hold} />
        </>}
        {booking.status === "PAYMENT_PENDING" && <>
          {expiry && <HoldClock until={Date.parse(expiry)} seats />}
          <Button disabled={busy} onClick={prepare}>토스 결제창 열기</Button>
        </>}
        {booking.status === "CONFIRMING" && <p role="status">결제가 확인되면 여기에 결과를 표시해요.</p>}
        {booking.status === "CONFIRMED" && <><p>결제를 확인하고 승차권을 확정했어요. 예약 번호 {id}</p>
          <Link className="ui-button" data-variant="secondary" to={reservationPath(id)}>내 예약 보기</Link></>}
        {booking.status === "EXPIRED" && <>
          <p>결제 시간이 지나 좌석이 풀렸어요.</p>
          <Button disabled={busy} onClick={() => restart()}>좌석 다시 선택하기</Button>
        </>}
        {(findAlternatives || (stage === "SEAT_SELECTION" && alternatives)) && <section className="transport-alternatives">
          <h2>다른 운행편</h2>
          {stage === "PAYMENT_PENDING" && <p>지금 좌석에서 결제를 다시 시도할 수 있어요. 홀드가 끝나면 다른 운행편으로 바꿀 수 있어요.</p>}
          {alternativesUnavailable && <p>지금은 대안을 불러오지 못했어요.</p>}
          {!alternativesUnavailable && !alternatives && <p role="status">다른 운행편을 찾고 있어요.</p>}
          {alternatives?.length === 0 && <p>다른 운행편이 없어요. 검색에서 날짜를 바꿔 보세요.</p>}
          {alternatives && alternatives.length > 0 && <ul>{alternatives.map((option) => <li key={option.step}>
            <div><strong>{option.step === "OTHER_DATE" ? "다른 날짜 · " : ""}{option.title}</strong>
              <p>{dateLabel(option.selection.date)} {option.detail} · {won(option.totalPrice)}</p>
            </div>
            {stage !== "PAYMENT_PENDING" && <Button variant="secondary" disabled={busy}
              onClick={() => restart(option)}>이 운행편으로 바꾸기</Button>}
          </li>)}</ul>}
        </section>}
      </section>
      {booking.status !== "SEAT_SELECTION" && <aside className="checkout-summary">
        <h2>예약 요약</h2><strong>{booking.title}</strong>
        <p>{dateLabel(booking.startsAt)} {clockLabel(booking.startsAt)} · {booking.detail}</p>
        <p>{booking.seats.map((seat) => `${seat.carNumber}호차 ${seat.seatNumber}`).join(", ")}</p>
        <p>총 결제 금액 <strong>{won(booking.amount)}</strong></p>
      </aside>}
    </div>
    {payment && <PaymentWindow payment={payment} close={() => setPayment(undefined)} onPay={demoPay} />}
  </section>;
}
