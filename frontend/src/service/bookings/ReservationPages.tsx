import { ArrowLeft, ArrowRight, BedDouble, ChevronRight, Clock3, MapPin, TicketCheck, TrainFront } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useParams } from "react-router";
import { Badge, Button, Tabs } from "../../common/ui";
import { BOOKING_POLL_MS } from "../booking-poll";
import { useService } from "../state";
import { CapacityNotice, type RunRequest } from "./booking-retry";
import { BookingMap, type MapMark } from "./BookingMap";
import { CancellationDialog } from "./CancellationDialog";
import {
  bookingApi, bookingKinds, clockLabel, dateLabel, findReservation, requestData, reservationPath, useBookingData, won, type Reservation,
} from "./data";

const icons = { LODGING: BedDouble, TRANSPORT: TrainFront, HOLIDAY: TicketCheck };

async function loadReservations(signal: AbortSignal, run: RunRequest) {
  const upcoming = await run(() => bookingApi.GET("/cart/reservations", { params: { query: { period: "UPCOMING" } }, signal }));
  const past = await run(() => bookingApi.GET("/cart/reservations", { params: { query: { period: "PAST" } }, signal }));
  return {
    upcoming: requestData(upcoming, "예정 예약을 불러오지 못했어요.").items,
    past: requestData(past, "지난 예약을 불러오지 못했어요.").items,
  };
}

function ReservationHint({ status }: Pick<Reservation, "status">) {
  if (status === "PAYMENT_CHECKING") return <p className="reservation-hint"><Clock3 size={13} aria-hidden />결제 결과를 확인하고 있어요. 자리는 유지돼요. 결제 결과가 확정되면 취소할 수 있어요.</p>;
  if (status === "EXPIRED") return <p className="reservation-hint"><Clock3 size={13} aria-hidden />결제 시간이 지나 풀렸어요.</p>;
  return null;
}

function ReservationList({ items }: { items: readonly Reservation[] }) {
  if (!items.length) return <p className="booking-empty">표시할 예약이 없어요.</p>;
  return <div className="reservation-list">{items.map((item) => {
    const Icon = icons[item.kind];
    return <article className="reservation-row" key={item.id}>
      <div className="booking-date">{item.startsAt
        ? <time dateTime={item.startsAt}><span>{dateLabel(item.startsAt)}</span><strong>{clockLabel(item.startsAt)}</strong></time>
        : <span>날짜 정보 없음</span>}</div>
      <div className="booking-summary">
        <small><Icon size={14} aria-hidden />{bookingKinds[item.kind]} <span>{item.id}</span></small>
        <h2>{item.title}</h2><p>{item.detail} · {item.party}</p>
        <ReservationHint status={item.status} />
      </div>
      <div className="booking-actions">
        <Badge kind={item.status} /><strong className="booking-price">{won(item.amount)}</strong>
        <div>
          {item.status === "EXPIRED" && <Link className="booking-mini-link" to={findReservation(item)}>다시 찾기</Link>}
          <Link className="service-text-link" to={reservationPath(item.id)}>상세 보기 <ChevronRight size={14} aria-hidden /></Link>
        </div>
      </div>
    </article>;
  })}</div>;
}

export function ReservationsPage() {
  const { result, retry, retryAt } = useBookingData(loadReservations, BOOKING_POLL_MS);
  const { cancelledReservations } = useService();
  const upcoming = result.state === "ready" ? result.data.upcoming.filter((item) => !cancelledReservations?.has(item.id)) : [];
  const past = result.state === "ready" ? result.data.past.map((item) => cancelledReservations?.get(item.id) ?? item) : [];
  const pastIds = new Set(past.map((item) => item.id));
  const recentlyCancelled = Array.from(cancelledReservations?.values() ?? []).filter((item) => !pastIds.has(item.id));
  return <section className="booking-page reservations-page">
    <Link to="/" className="booking-back service-text-link"><ArrowLeft size={16} aria-hidden /> 메인으로</Link>
    <h1>내 예약</h1>
    {retryAt !== undefined ? <CapacityNotice compact retryAt={retryAt} />
      : result.state === "loading" ? <p role="status">예약 내역을 불러오고 있어요.</p>
      : result.state === "error" ? <p role="alert">{result.message} <Button variant="secondary" onClick={retry}>다시 시도</Button></p>
      : <Tabs label="예약 기간" tabs={[
        { id: "upcoming", label: <>예정 <span>{upcoming.length}</span></>, content: <ReservationList items={upcoming} /> },
        { id: "past", label: <>지난 <span>{past.length + recentlyCancelled.length}</span></>, content: <ReservationList items={[...recentlyCancelled, ...past]} /> },
      ]} />}
  </section>;
}

export function ReservationPage() {
  const { reservationId } = useParams();
  return <ReservationDetails key={reservationId} id={reservationId ?? ""} />;
}

function ReservationDetails({ id }: { id: string }) {
  const { cancelledReservations, recordCancellation } = useService();
  const load = useCallback(async (signal: AbortSignal, run: RunRequest) => {
    const response = await run(() => bookingApi.GET("/cart/reservations/{reservationId}", { params: { path: { reservationId: id } }, signal }));
    return requestData(response, response.response.status === 404 ? "예약을 찾을 수 없어요." : "예약을 불러오지 못했어요.");
  }, [id]);
  const { result, retry, retryAt } = useBookingData(load, BOOKING_POLL_MS);
  const [cancelling, setCancelling] = useState<Reservation>();
  const reservation = cancelledReservations?.get(id) ?? (result.state === "ready" ? result.data : undefined);
  return <section className="booking-page reservation-detail">
    <Link to="/reservations" className="booking-back service-text-link"><ArrowLeft size={16} aria-hidden /> 내 예약으로</Link>
    {reservation ? <ReservationSummary reservation={reservation} onCancel={() => setCancelling(reservation)} />
      : retryAt !== undefined ? <CapacityNotice retryAt={retryAt} />
      : result.state === "loading" ? <h1 role="status">예약을 불러오고 있어요.</h1>
      : result.state === "error" ? <div className="booking-empty"><h1>{result.message}</h1>
        {!result.notFound && <Button variant="secondary" onClick={retry}>다시 시도</Button>}</div>
      : null}
    {cancelling && <CancellationDialog reservation={cancelling} onClose={() => setCancelling(undefined)} onCancelled={recordCancellation} />}
  </section>;
}

function ReservationSummary({ reservation, onCancel }: {
  reservation: Reservation; onCancel: () => void;
}) {
  const Icon = icons[reservation.kind];
  const original = { id: "original", label: reservation.title };
  const marks: MapMark[] = reservation.kind === "LODGING"
    ? reservation.point?.length ? [{ ...original, point: reservation.point }] : []
    : reservation.routeId ? [{ ...original, routeId: reservation.routeId }] : [];
  return <>
    <div className="detail-booking-heading">
      <div><small><Icon size={15} aria-hidden /> {bookingKinds[reservation.kind]} · {reservation.id}</small>
        <h1>{reservation.title}</h1></div><Badge kind={reservation.status} />
    </div>
    <div className="reservation-detail-grid">
      <section className="reservation-info">
        <h2>예약 정보</h2>
        <dl>
          <div><dt>예약 번호</dt><dd>{reservation.id}</dd></div>
          <div><dt>{reservation.kind === "LODGING" ? "체크인" : "출발"}</dt><dd>{reservation.startsAt ? dateLabel(reservation.startsAt) + " " + clockLabel(reservation.startsAt) : "—"}</dd></div>
          <div><dt>{reservation.kind === "LODGING" ? "체크아웃" : "도착"}</dt><dd>{reservation.endsAt ? dateLabel(reservation.endsAt) + " " + clockLabel(reservation.endsAt) : "—"}</dd></div>
          <div><dt>{reservation.kind === "LODGING" ? "객실" : "좌석"}</dt><dd>{reservation.detail}</dd></div>
          <div><dt>{reservation.kind === "LODGING" ? "인원" : "매수"}</dt><dd>{reservation.party}</dd></div>
          {reservation.paidAt && <div><dt>결제 시각</dt><dd>{dateLabel(reservation.paidAt)} {clockLabel(reservation.paidAt)}</dd></div>}
          <div><dt>예약 금액</dt><dd className="booking-price">{won(reservation.amount)}</dd></div>
        </dl>
        <ReservationHint status={reservation.status} />
        <div className="reservation-detail-actions">
          {reservation.status === "CONFIRMED" && <Button variant="danger" onClick={onCancel}>예약 취소</Button>}
          {reservation.status === "EXPIRED" && <Link className="booking-mini-link" to={findReservation(reservation)}>다시 찾기 <ArrowRight size={14} aria-hidden /></Link>}
        </div>
      </section>
      <section className="reservation-info"><h2><MapPin size={17} aria-hidden /> {reservation.kind === "LODGING" ? "숙소 위치" : "출발·도착 위치"}</h2>
        <BookingMap marks={marks} title="예약 위치 지도" /></section>
    </div>
  </>;
}
