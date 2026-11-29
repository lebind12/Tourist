import { ScreenTitle } from "./ScreenTitle";
import { ArrowRight, BusFront, TrainFront } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "../common/ui/controls";
import { bookingApi, bookingHeaders, returnToEntry, type BookingAccess } from "./booking-api";
import { clock, dayLabel, number, type Failure, type Trip } from "./data";
import "./booking.css";

const SeatSelection = lazy(() => import("./SeatSelection"));
type Resource = { kind: "loading" } | { kind: "error" } | { kind: "ready"; trips: Trip[] };

export default function Booking({ eventId, admission, windowId, maxSeats, demoMode, fail, requireSignIn }: BookingAccess & {
  maxSeats: number; demoMode?: Trip["mode"]; fail: (failure: Failure) => void; requireSignIn: () => void;
}) {
  const [resource, setResource] = useState<Resource>({ kind: "loading" });
  const [selected, setSelected] = useState<Trip>();
  const [previewMode, setPreviewMode] = useState(demoMode);
  const [revision, setRevision] = useState(0);
  const endsAt = Date.parse(admission.expiresAt);
  const abandonedKey = "tourist-holiday-abandoned-window-" + eventId;

  useEffect(() => {
    function leave() {
      const candidates = sessionStorage.getItem(abandonedKey)?.split(",") ?? [];
      if (!candidates.includes(windowId)) sessionStorage.setItem(abandonedKey, [...candidates, windowId].join(","));
    }
    window.addEventListener("pagehide", leave);
    window.addEventListener("popstate", leave, true);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("popstate", leave, true);
    };
  }, [abandonedKey, windowId]);

  useEffect(() => {
    function expire() { if (Date.now() >= endsAt) fail("expired"); }
    expire();
    const timer = window.setInterval(expire, 1000);
    return () => window.clearInterval(timer);
  }, [endsAt, fail]);

  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    setResource({ kind: "loading" });
    async function load() {
      try {
        const abandonedWindows = sessionStorage.getItem(abandonedKey);
        const candidates = abandonedWindows?.split(",") ?? [];
        const header = bookingHeaders({ eventId, admission, windowId });
        const getTrips = (abandonedWindow?: string) => bookingApi.GET("/holiday/events/{eventId}/trips", {
          params: { path: { eventId }, header: abandonedWindow ? { ...header, "X-Holiday-Abandoned-Window": abandonedWindow } : header },
          signal: controller.signal,
        });
        let result = await getTrips(candidates.pop());
        while (!controller.signal.aborted && result.error?.code === "OTHER_WINDOW" && candidates.length) {
          result = await getTrips(candidates.pop());
        }
        if (controller.signal.aborted) return;
        const { data, error } = result;
        if (returnToEntry(error?.code, fail, requireSignIn)) return;
        if (data && abandonedWindows && sessionStorage.getItem(abandonedKey) === abandonedWindows) {
          sessionStorage.removeItem(abandonedKey);
        }
        if (error?.code === "SOLD_OUT" || (data?.items.length && data.items.every((trip) => trip.remaining === 0))) fail("sold-out");
        else {
          const preview = previewMode && data?.items.find((trip) => trip.mode === previewMode && trip.remaining > 0);
          if (preview) setSelected(preview);
          else setResource(data ? { kind: "ready", trips: data.items } : { kind: "error" });
        }
      } catch { if (!controller.signal.aborted) setResource({ kind: "error" }); }
    }
    void load();
    return () => controller.abort();
  }, [abandonedKey, admission, eventId, fail, previewMode, requireSignIn, revision, selected, windowId]);

  if (selected) return <Suspense fallback={<p className="holiday-card holiday-notice" role="status">좌석 배치도를 불러오는 중이에요.</p>}>
    <SeatSelection access={{ eventId, admission, windowId }} trip={selected} maxSeats={maxSeats} back={() => { setPreviewMode(undefined); setSelected(undefined); }} fail={fail} requireSignIn={requireSignIn} />
  </Suspense>;

  return <section className="holiday-card holiday-trips">
    <header><span className="holiday-icon"><TrainFront size={24} aria-hidden /></span><div><ScreenTitle>운행편 선택</ScreenTitle><p>특별 예매 대상 운행편을 선택하면 좌석을 볼 수 있어요.</p></div></header>
    {resource.kind === "loading" && <p role="status">운행편을 불러오는 중이에요.</p>}
    {resource.kind === "error" && <div className="holiday-error" role="alert">운행편을 불러오지 못했어요. <Button variant="secondary" onClick={() => setRevision((value) => value + 1)}>다시 시도</Button></div>}
    {resource.kind === "ready" && <>
      <div className="holiday-trip-columns" aria-hidden><span>운행일 · 편명</span><span>출발 → 도착</span><span>남은 좌석</span></div>
      {resource.trips.length ? <ul className="holiday-trip-list">{resource.trips.map((trip) => <TripRow trip={trip} key={trip.id} choose={() => setSelected(trip)} />)}</ul>
        : <p>특별 예매 대상 운행편이 없어요.</p>}
    </>}
  </section>;
}

function TripRow({ trip, choose }: { trip: Trip; choose: () => void }) {
  const Icon = trip.mode === "BUS" ? BusFront : TrainFront;
  const soldOut = trip.remaining === 0;
  return <li className="holiday-trip" data-available={!soldOut}>
    <div className="holiday-trip-name"><span className="holiday-icon"><Icon size={19} aria-hidden /></span><div><small>{dayLabel(trip.departureAt)}</small><strong>{trip.vehicle}</strong></div></div>
    <div className="holiday-trip-times"><div><strong>{clock(trip.departureAt)}</strong><small>{trip.from}</small></div><ArrowRight size={16} aria-hidden />
      <div><strong>{clock(trip.arrivalAt)}</strong><small>{trip.to}</small></div></div>
    <span className="holiday-tag" data-tone={soldOut ? "amber" : undefined}>{soldOut ? "매진" : `${number.format(trip.remaining)}석`}</span>
    <Button variant="secondary" disabled={soldOut} aria-label={soldOut ? `${trip.vehicle} 매진` : `${trip.vehicle} 좌석 보기`} onClick={choose}>
      {soldOut ? "선택 불가" : "좌석 보기"} <ArrowRight size={14} aria-hidden />
    </Button>
  </li>;
}
