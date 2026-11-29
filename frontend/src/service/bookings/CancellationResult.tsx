import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { Link } from "react-router";
import { seoulCalendarDay } from "../../common/seoul-date";
import { Badge } from "../../common/ui";
import { bookingKinds, won, type Cancellation, type Reservation } from "./data";

function bookingDay(value: string | undefined) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? seoulCalendarDay(new Date(time)) : undefined;
}

function lodgingSearch(reservation: Extract<Reservation, { kind: "LODGING" }>, original: Reservation, view: "stay-dates" | "nearby-stays") {
  const previous = original.kind === "LODGING" ? original : undefined;
  const selection = { ...previous?.selection, ...reservation.selection };
  const { lodgingId, guests } = selection;
  const checkIn = selection.checkIn || bookingDay(reservation.startsAt || previous?.startsAt);
  const checkOut = selection.checkOut || bookingDay(reservation.endsAt || previous?.endsAt);
  const point = reservation.point ?? previous?.point;
  const params = new URLSearchParams({ view, q: reservation.title || "숙소" });
  if (lodgingId) params.set("lodgingId", lodgingId);
  if (point?.length === 2) params.set("near", point.join(","));
  if (checkIn && checkOut) {
    params.set("checkIn", checkIn);
    params.set("checkOut", checkOut);
  }
  if (guests) params.set("guests", String(guests));
  return "/?" + params;
}

function transportSearch(reservation: Exclude<Reservation, { kind: "LODGING" }>, original: Reservation) {
  const previous = original.kind === "LODGING" ? undefined : original;
  const selection = { ...previous?.selection, ...reservation.selection };
  const date = selection.date || bookingDay(reservation.startsAt || previous?.startsAt);
  const routeId = reservation.routeId || previous?.routeId;
  const params = new URLSearchParams({ view: "transport", q: reservation.title || "교통편" });
  if (routeId) params.set("routeId", routeId);
  if (date) params.set("date", date);
  if (selection.passengers) params.set("passengers", String(selection.passengers));
  return "/?" + params;
}

export function CancellationResult({ result, original, onNavigate }: {
  result: Cancellation; original: Reservation; onNavigate: () => void;
}) {
  const { reservation, quote } = result;
  const summary = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { summary.current?.focus(); }, []);

  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) onNavigate();
  }

  return <div className="cancel-result">
    <p ref={summary} tabIndex={-1}><strong>{reservation.title}</strong> <Badge kind={reservation.status} /></p>
    <dl className="refund-calculation">
      <div><dt>{bookingKinds[reservation.kind]} 예약 번호</dt><dd>{reservation.id}</dd></div>
      <div><dt>결제 금액</dt><dd>{won(quote.originalAmount)}</dd></div>
      <div><dt>취소 수수료</dt><dd>{won(quote.feeAmount)}</dd></div>
      <div><dt>환불 금액</dt><dd>{won(quote.refundAmount)}</dd></div>
    </dl>
    <div className="cancel-alternatives">
      {reservation.kind === "LODGING" ? <>
        <div><h3>일정을 바꾸고 싶으신가요?</h3>
          <Link className="service-text-link" to={lodgingSearch(reservation, original, "stay-dates")} onClick={follow}>날짜 바꿔 다시 찾기</Link></div>
        <div><h3>다른 숙소를 찾으시나요?</h3>
          <Link className="service-text-link" to={lodgingSearch(reservation, original, "nearby-stays")} onClick={follow}>주변 숙소 보기</Link></div>
      </> : <div><h3>다른 교통편을 찾으시나요?</h3>
        <Link className="service-text-link" to={transportSearch(reservation, original)} onClick={follow}>교통편 다시 검색하기</Link></div>}
    </div>
    <div className="cancel-actions">
      <Link className="ui-button" data-variant="secondary" to="/" replace onClick={follow}>홈으로</Link>
      <Link className="ui-button" data-variant="primary" to="/cart" replace onClick={follow}>장바구니</Link>
    </div>
  </div>;
}
