import { useIsPresent } from "motion/react";
import { Search, TrainFront } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { seoulCalendarDay } from "../../common/seoul-date";
import { Panel } from "../../common/ui";
import { clockLabel, shortDate, won } from "../bookings/data";
import { errorMessage, routeDetail, stopMatches, tripResults } from "./api";
import { AddToPlan, type MapCart } from "./CartDock";
import { Counter } from "./MapFields";
import { defaultVisit, type RouteSelection, type Stop, type Trip } from "./model";
import { Suggestions, useSuggestionKeys } from "./Typeahead";

function StopField({ label, selected, onChange }: { label: string; selected?: Stop; onChange: (value?: Stop) => void }) {
  const [query, setQuery] = useState(selected?.name ?? "");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Stop[]>([]);
  const [error, setError] = useState("");
  const id = useId();
  useEffect(() => {
    if (!open || !query.trim() || selected?.name === query) { setOptions([]); return; }
    const controller = new AbortController();
    setOptions([]);
    setError("");
    const timer = setTimeout(() => {
      void stopMatches(query, controller.signal).then((items) => {
        if (!controller.signal.aborted) setOptions(items);
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(error, "정류장을 검색하지 못했어요."));
      });
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, selected]);

  function choose(value: Stop) {
    onChange(value);
    setQuery(value.name);
    setOpen(false);
  }
  const keys = useSuggestionKeys(options, choose);
  return <div className="map-stop-field" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <label htmlFor={id + "-input"}>{label}</label>
    <input id={id + "-input"} type="text" placeholder={label + " 검색"} value={query} autoComplete="off" maxLength={80}
      aria-controls={open && options.length ? id : undefined}
      onFocus={() => setOpen(true)} onChange={(event) => {
        setQuery(event.currentTarget.value); onChange(); setOpen(true); keys.reset();
      }} onKeyDown={(event) => { keys.keys(event); if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); } }} />
    {open && options.length > 0 && <Suggestions id={id} choices={options} active={keys.active} choose={choose}
      keyFor={(option) => option.id} labelFor={(option) => option.name} />}
    {error && <p role="status">{error}</p>}
  </div>;
}

function TripCard({ trip, date, passengers, cart, highlight }: {
  trip: Trip; date: string; passengers: number; cart: MapCart; highlight: (active: boolean) => void;
}) {
  const [preferred, setPreferred] = useState<Trip["grades"][number]["code"]>();
  const overnight = seoulCalendarDay(new Date(trip.arrivalAt)) > seoulCalendarDay(new Date(trip.departureAt));
  const grade = trip.grades.find(({ code }) => code === preferred) ?? trip.grades.find(({ remaining }) => remaining >= passengers) ?? trip.grades[0];
  return <article className="map-trip" onMouseEnter={() => highlight(true)} onMouseLeave={() => highlight(false)}
    onFocus={() => highlight(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) highlight(false); }}>
    <header><span>{trip.vehicle} <strong>{clockLabel(trip.departureAt)} → {overnight ? "익일 " : ""}{clockLabel(trip.arrivalAt)}</strong></span>
      <small>{Math.floor(trip.minutes / 60)}시간 {trip.minutes % 60}분</small></header>
    <div className="map-trip-grades" role="group" aria-label="좌석 등급">
      {trip.grades.map((entry) => <button type="button" key={entry.code} aria-pressed={grade?.code === entry.code}
        disabled={entry.remaining < passengers} onClick={() => setPreferred(entry.code)}>
        <span>{entry.name}</span><small>잔여 {entry.remaining}석</small><strong>{won(entry.fare)}</strong>
      </button>)}
    </div>
    <footer><span>{passengers}매 <strong>{grade ? won(grade.fare * passengers) : "—"}</strong></span>
      {trip.holidayEventId ? <a className="service-text-link" href={"/holiday/" + encodeURIComponent(trip.holidayEventId)}>
        명절 특별 예매
      </a> : <AddToPlan cart={cart} disabled={!grade || grade.remaining < passengers}
        draft={grade && { kind: "TRANSPORT", selection: { tripId: trip.id, grade: grade.code, date, passengers } }} />}
    </footer>
  </article>;
}

export function TransportPanel({ close, onRoute, onHighlight, cart, initialDate, initialPassengers = 1 }: {
  close: () => void; onRoute: (result?: RouteSelection) => void; onHighlight: (active: boolean) => void; cart: MapCart;
  initialDate?: string; initialPassengers?: number;
}) {
  const [from, setFrom] = useState<Stop>();
  const [to, setTo] = useState<Stop>();
  const [date, setDate] = useState(() => initialDate ?? defaultVisit());
  const [passengers, setPassengers] = useState(initialPassengers);
  const [results, setResults] = useState<{ items: Trip[]; date: string; passengers: number }>();
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const active = useRef<AbortController>(null);
  const form = useId();
  const present = useIsPresent();
  useEffect(() => { if (!present) active.current?.abort(); }, [present]);

  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!from || !to || from.id === to.id || !date) { setError("서로 다른 출발지와 도착지, 날짜를 선택해 주세요."); return; }
    active.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setWaiting(true);
    setError("");
    try {
      const items = await tripResults({ from: from.id, to: to.id, date, passengers }, signal);
      const id = items[0]?.routeId;
      const route = id ? await routeDetail(id, signal) : undefined;
      if (signal.aborted) return;
      setResults({ items, date, passengers });
      onRoute(id ? { route, from, to } : undefined);
    } catch (failure) {
      if (!signal.aborted) setError(errorMessage(failure, "교통편을 검색하지 못했어요."));
    } finally {
      if (!signal.aborted) setWaiting(false);
    }
  }

  function clearResults() {
    active.current?.abort();
    setResults(undefined);
    setWaiting(false);
    onHighlight(false);
    onRoute();
  }

  return <Panel side="left" title={<><small><TrainFront size={13} aria-hidden />출발과 도착</small>가는 교통편</>} onClose={close}
    footer={<div className="map-transport-footer"><button type="submit" className="ui-button" form={form} disabled={waiting}>
      <Search size={15} aria-hidden /> 검색</button></div>}>
    <form className="map-transport-form" id={form} onSubmit={(event) => { void submit(event); }}>
      <div className="map-stops"><StopField label="출발지" selected={from} onChange={setFrom} />
        <StopField label="도착지" selected={to} onChange={setTo} /></div>
      <div className="map-departure"><label>출발 날짜<input type="date" required value={date}
        onChange={(event) => setDate(event.currentTarget.value)} /></label>
        <Counter label="매수" value={passengers} suffix="매" onChange={setPassengers} /></div>
      {error && <p role="status">{error}</p>}
      {waiting && <p role="status">교통편을 찾는 중이에요.</p>}
    </form>
    {results && <div className="map-trip-results">
      <header><div><h3>예시 시간표 · {shortDate(results.date)}</h3><small>좌석은 예약할 때 골라요.</small></div>
        <button type="button" className="service-text-link" onClick={clearResults}>검색 결과 닫기</button></header>
      {!results.items.length && <p>조건에 맞는 교통편이 없어요.</p>}
      {results.items.map((trip) => <TripCard key={trip.id + results.date} trip={trip} date={results.date}
        passengers={results.passengers} cart={cart} highlight={onHighlight} />)}
    </div>}
  </Panel>;
}
