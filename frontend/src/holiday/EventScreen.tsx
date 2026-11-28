import { ScreenTitle } from "./ScreenTitle";
import { useEffect, useRef, useState } from "react";
import { Button } from "../common/ui/controls";
import { Coast } from "./Coast";
import { dayLabel, openingLabel, type HolidayEvent } from "./data";
import { LightIcon } from "./LightIcon";

function OpeningCountdown({ until, onOpening }: { until: number; onOpening: () => void }) {
  const [now, setNow] = useState(Date.now);
  const notified = useRef<number | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    function tick() {
      const time = Date.now();
      setNow(time);
      if (time < until) timer = window.setTimeout(tick, (until - time) % 1000 || 1000);
      else if (notified.current !== until) { notified.current = until; onOpening(); }
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [until, onOpening]);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const digits = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  return <div className="holiday-countdown" role="timer" aria-label="예매 오픈까지">{["일", "시", "분", "초"].map((unit, index) =>
    <div key={unit}><strong>{String(digits[index]).padStart(2, "0")}</strong><small>{unit}</small></div>)}</div>;
}

export function EventScreen({ event, joining, join, onOpening, error }: {
  event: HolidayEvent; joining: boolean; join: () => void; onOpening: () => void; error: string;
}) {
  return <div className="holiday-event">
    <section className="holiday-card holiday-event-hero">
      <div><span className="holiday-tag"><LightIcon name="ticket" size={14} /> 명절 특별 예매</span>
        <ScreenTitle>{event.name.replace(/ · 오픈 예정$/, "")}</ScreenTitle><p>설 연휴에 운행하는 열차와 고속버스를 미리 예매하세요.</p>
        <div className="holiday-opening"><span className="holiday-icon"><LightIcon name="calendar" size={19} /></span>
          <div><small>예매 오픈</small><strong>{openingLabel(event.opensAt)}</strong></div></div>
      </div><Coast />
    </section>
    <div className="holiday-event-grid">
      <section className="holiday-card holiday-event-action">
        <h2>{event.status === "UPCOMING" ? "예매 오픈까지" : event.status === "OPEN" ? "지금 줄을 설 수 있어요" : "예매가 종료됐어요"}</h2>
        {event.status === "UPCOMING" && <OpeningCountdown until={Date.parse(event.opensAt)} onOpening={onOpening} />}
        {event.status === "OPEN" && <div className="holiday-event-open"><span className="holiday-icon"><LightIcon name="check" size={20} /></span>
          <div><strong>예매가 열렸어요</strong><p>줄을 서면 도착한 순서대로 입장해요.</p></div></div>}
        <Button disabled={joining || event.status !== "OPEN"} onClick={join}><LightIcon name="ticket" size={15} /> {joining ? "줄 서는 중…" : "줄 서기"} <LightIcon name="forward" /></Button>
        {event.status === "UPCOMING" && <p>오픈 전에는 줄을 설 수 없어요.</p>}
        <p>로그인 없이 줄을 설 수 있어요.</p>
        {error && <p className="holiday-error" role="alert">{error}</p>}
      </section>
      <section className="holiday-card holiday-event-info">
        <h2>예매 안내</h2>
        <dl><dt><LightIcon name="calendar" size={15} /> 대상 운행 기간</dt><dd>{dayLabel(event.travelFrom)} ~ {dayLabel(event.travelTo)}</dd>
          <dt><LightIcon name="ticket" size={15} /> 구매 한도</dt><dd>1인 최대 {event.maxSeats}매</dd></dl>
        <h3><LightIcon name="rail" size={15} /> 대상 노선</h3>
        <ul>{event.routes.map(({ from, to, mode }) => <li key={`${mode}/${from}/${to}`}>
          <strong><LightIcon name={mode === "RAIL" ? "rail" : "bus"} size={13} /> {from} ↔ {to}</strong><small>{mode === "RAIL" ? "열차" : "고속버스"}</small>
        </li>)}</ul>
      </section>
    </div>
  </div>;
}
