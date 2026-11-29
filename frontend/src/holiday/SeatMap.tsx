import { useId, type KeyboardEvent } from "react";
import type { Coach, Seat } from "./data";

const status = {
  AVAILABLE: { title: "선택 가능", marker: "" },
  HELD_BY_YOU: { title: "선택됨", marker: "✓" },
  HELD: { title: "다른 사람이 잡음", marker: "‖" },
  SOLD: { title: "판매됨", marker: "×" },
};
const legend: Seat["status"][] = ["AVAILABLE", "HELD_BY_YOU", "HELD", "SOLD"];
const lane = { RAIL_2_2: [58, 94, 151, 187], RAIL_2_1: [58, 94, 151, 187], BUS_1_2: [56, 92, 143, 179], BUS_2_2: [58, 94, 151, 187] };

type Geometry = { bus: boolean; backward: boolean; width: number; spacing: number; aisleEnd: number; y: Record<string, number> };

export function SeatMap({ coach, busy, ownSeats, select, geometry }: {
  coach: Coach; busy: boolean; ownSeats: Set<string>; select: (seat: Seat) => void; geometry?: Geometry;
}) {
  const held = useId();
  const bus = geometry?.bus ?? coach.layout.startsWith("BUS_");
  const maxRow = Math.max(1, ...coach.seats.map((seat) => seat.row));
  const wideRows = new Set(coach.seats.filter((seat) => seat.column === 4).map((seat) => seat.row));
  const width = geometry?.width ?? Math.max(760, 142 + (maxRow - 1) * 63.5);
  function move(event: KeyboardEvent<HTMLButtonElement>, current: Seat) {
    const rowAxis = event.key === "ArrowLeft" || event.key === "ArrowRight";
    if (!rowAxis && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const sign = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const axis = rowAxis ? "row" : "column";
    const perpendicular = rowAxis ? "column" : "row";
    const next = coach.seats.filter((seat) => seat[perpendicular] === current[perpendicular]
      && (seat[axis] - current[axis]) * sign > 0
      && (ownSeats.has(seat.id) || seat.status !== "HELD" && seat.status !== "SOLD"))
      .sort((a, b) => (a[axis] - b[axis]) * sign)[0];
    if (next) {
      const group = event.currentTarget.closest("svg");
      group?.querySelector<HTMLButtonElement>(`[data-seat-row="${next.row}"][data-seat-column="${next.column}"]`)?.focus();
    }
  }
  const indexLabel = (seat: Seat) => `${bus ? "버스" : `${coach.number}호차`} ${seat.id}`;
  return <>
    <div className="holiday-seat-sheet" tabIndex={0} aria-label="좌석 배치도 스크롤 영역">
      <svg viewBox={`0 0 ${width} 237`} role="group" aria-label={coach.layout === "BUS_2_2" ? "일반 버스 좌석" : bus ? "버스 우등 1-2 좌석" : `열차 ${coach.number}호차 좌석`}>
        <defs><pattern id={held} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(40)">
          <path d="M0 0V7H3V0Z" fill="#e5bf93" /><path d="M3 0V7H7V0Z" fill="#f6e7d1" />
        </pattern></defs>
        <text x="22" y="20">창가</text><text x={width - 67} y="20">진행 방향</text>
        <path d={geometry?.backward ? "M630 16h30m0 0-6-5m6 5-6 5" : "M660 16h-30m0 0 6-5m-6 5 6 5"}
          transform={`translate(${width - 760})`}
          stroke="#176271" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <rect className="holiday-seat-car" x="20" y="34" width={width - 40} height="186" rx="39" />
        <path className="holiday-seat-window" d={`M55 40H${width - 54}M55 214H${width - 54}`} />
        <rect className="holiday-seat-aisle" x="39" y="126" width={geometry?.aisleEnd ?? width - 89} height="12" rx="6" />
        <text x="35" y="136">통로</text><text x="22" y="233">창가</text>
        {coach.seats.map((seat) => {
          const selected = ownSeats.has(seat.id);
          const state = selected ? "HELD_BY_YOU" : seat.status === "HELD_BY_YOU" ? "AVAILABLE" : seat.status;
          const x = 74 + (seat.row - 1) * (geometry?.spacing ?? 63.5);
          const y = geometry?.y[seat.id] ?? (wideRows.has(seat.row) ? 58 + seat.column * 32 : lane[coach.layout][seat.column]);
          return <g className="holiday-seat" key={seat.id} data-state={state}>
            <rect x={x} y={y} width="45" height="26" rx="6" fill={state === "HELD" ? `url(#${held})` : undefined} />
            <path d={`M${x + 7} ${y + 5}v16`} stroke="currentColor" strokeOpacity=".35" strokeLinecap="round" />
            <foreignObject x={x} y={y} width="45" height="26"><button type="button"
              aria-label={`${indexLabel(seat)} ${seat.location === "WINDOW" ? "창가" : "통로"} ${status[state].title}`}
              data-seat-row={seat.row} data-seat-column={seat.column} onKeyDown={(event) => move(event, seat)}
              aria-pressed={selected} aria-disabled={busy || undefined} disabled={state === "HELD" || state === "SOLD"}
              onClick={() => { if (!busy) select(seat); }}>{seat.id}{status[state].marker && <small aria-hidden>{status[state].marker}</small>}</button></foreignObject>
          </g>;
        })}
      </svg>
    </div>
    <ul className="holiday-seat-legend">{legend.map((key) =>
      <li key={key}><span data-state={key} aria-hidden>{status[key].marker}</span>{status[key].title}</li>)}</ul>
  </>;
}
