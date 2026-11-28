import { Radio } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { observeQueuePresence, queueFingerprint } from "../common/holiday-queue-presence";
import { Chart } from "./Chart";
import { clock, int, readAdmin, type AdminApi, type AdminSchemas, useAdminData } from "./data";
import { CardTitle, LoadNotice, PageTitle, Tag } from "./parts";

type Monitor = AdminSchemas["AdminQueueMonitor"];
type Flow = AdminSchemas["AdminQueueFlow"];
type Point = { x: number; y: number };
const colors = { simulated: "#6f8ca2", actual: "#62bedb", self: "#d3f6ff", admitted: "#a7ddca", expired: "#e49484" };
const stops = [
  ["유입", "대기 신청"], ["대기 줄", "순번 대기"], ["게이트", "입장권 발급"],
  ["좌석 선택", "잔여 좌석 조회"], ["홀드", "좌석 임시 확보"], ["결제 완료", "예매 확정"],
];

function useMyFlows(flows: Flow[]) {
  const [fingerprints, setFingerprints] = useState<ReadonlySet<string>>(new Set());
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined" || !crypto.subtle) return;
    return observeQueuePresence((fingerprint, present) => setFingerprints((current) => {
      const next = new Set(current);
      if (present) next.add(fingerprint);
      else next.delete(fingerprint);
      return next;
    }));
  }, []);
  useEffect(() => {
    if (!fingerprints.size) { setMine(new Set()); return; }
    let active = true;
    const actual = flows.filter(({ actor }) => actor === "ACTUAL");
    void Promise.all(actual.map(async ({ id }) => ({ id, match: fingerprints.has(await queueFingerprint(id)) })))
      .then((rows) => { if (active) setMine(new Set(rows.filter(({ match }) => match).map(({ id }) => id))); });
    return () => { active = false; };
  }, [flows, fingerprints]);
  return mine;
}

const pollAfter = (data: Monitor) => data.pollAfterMs;
export function QueueMonitor({ api }: { api: AdminApi }) {
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/queue", { signal })), [api]);
  const loadTraffic = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/traffic/runs/current", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, pollAfter);
  const traffic = useAdminData(loadTraffic, 2000).resource;
  const active = traffic.kind === "ready" && traffic.data.run?.status === "RUNNING";
  return <>
    <PageTitle title="대기열 관제" summary="2027 설 특별 예매의 대기열과 좌석 흐름">{active && <Tag tone="mint">트래픽 프리셋 실행 중</Tag>}</PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <>
      {resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      <QueueContent data={resource.data} />
    </>}
  </>;
}

function QueueContent({ data }: { data: Monitor }) {
  const { waiting, trend, admissionsPerSecond, activeAdmissions, pendingAdmissions, expiredAdmissions, remainingSeats, flows, pollAfterMs } = data;
  const issued = trend.reduce((total, sample) => total + sample.issued, 0);
  const step = Math.max(1, Math.ceil(Math.max(0, ...trend.flatMap(({ issued, expired }) => [issued, expired])) / 3));
  const total = waiting.actual + waiting.simulated;
  const mine = useMyFlows(flows);
  const stats = [
    { title: "대기 인원", amount: total, unit: "명", description: `실제 ${int.format(waiting.actual)}명 · 가상 ${int.format(waiting.simulated)}명`, color: "blue" },
    { title: "입장 속도", amount: admissionsPerSecond, unit: "명/초", description: "현재 입장 속도" },
    { title: "입장권 발급", amount: issued, unit: "건", description: `입장 ${int.format(activeAdmissions)}명 · 입장 가능 ${int.format(pendingAdmissions)}명`, color: "mint" },
    { title: "만료", amount: expiredAdmissions, unit: "건", description: "현재 행사 누적", color: "coral" },
    { title: "남은 좌석", amount: remainingSeats, unit: "석", description: "대상 운행편 합계" },
  ];
  return <div className="ops-stack">
    <section className="ops-card ops-stat-strip ops-queue-stats">{stats.map(({ title, amount, unit, description, color }) =>
      <div key={title} aria-label={title}><h2>{title}</h2><strong className={color ? `ops-${color}` : undefined}>{int.format(amount)}</strong><span>{unit}</span><p>{description}</p></div>)}</section>
    <section className="ops-card ops-flow-card"><CardTitle title="입장 흐름" description="대기 신청부터 좌석 배정과 결제 확정까지">
      <span className="ops-flow-refresh"><Radio size={14} aria-hidden />{pollAfterMs / 1000}초마다 갱신, 점 움직임은 보간</span></CardTitle>
      <div className="ops-flow"><ol>{stops.map(([title, description]) => <li key={title}><strong>{title}</strong><small>{description}</small></li>)}</ol>
        <FlowCanvas flows={flows} total={total} interval={pollAfterMs} mine={mine} summary={`가상 사용자 ${int.format(waiting.simulated)}명, 실제 방문자 ${int.format(waiting.actual)}명 대기 중. 이 브라우저의 대기·입장 표식 ${mine.size}개.`} />
      </div>
      <div className="ops-flow-legend">
        <span><i style={{ background: colors.simulated }} />가상 사용자</span><span><i style={{ background: colors.actual }} />실제 방문자</span>
        <span><i className="ops-self-dot" />나 (이 브라우저)</span><span><i style={{ background: colors.admitted }} />입장 완료</span>
        <span><i style={{ background: colors.expired }} />입장권 만료</span><strong>1점 = 10명 <small>· 실제 방문자는 1명씩 표시</small></strong>
      </div>
    </section>
    <section className="ops-card"><CardTitle title="입장권 발급 · 만료" description="최근 표본의 발급 및 만료 건수" />
      <Chart title="입장권 발급 및 만료 추이" labels={trend.map(({ at }) => clock(at))} ticks={[0, step, step * 2, step * 3]}
        series={[{ label: "입장권 발급", color: "#87c9de", values: trend.map((row) => row.issued) },
          { label: "입장권 만료", color: "#e49484", values: trend.map((row) => row.expired) }]} />
    </section>
  </div>;
}

const width = 1200;
const height = 172;
const gate = 566;
const end = 44;
const lineLength = (total: number) => Math.min(gate - end, 20 + total * 0.57);

function FlowCanvas({ flows, total, interval, mine, summary }: {
  flows: Flow[]; total: number; interval: number; mine: ReadonlySet<string>; summary: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const prior = useRef(new Map<string, Point>());
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const waiting = flows.filter((flow) => flow.stage === "WAITING").sort((a, b) => b.progress - a.progress);
    const columns = Math.max(1, Math.ceil(waiting.length / 6));
    const span = lineLength(total);
    const delta = span / columns;
    const destinations = new Map(waiting.map((flow, index) => [flow.id, { x: gate - 26 - Math.floor(index / 6) * delta, y: 61 + index % 6 * 10 }]));
    const dots = flows.map((flow, index) => {
      const target = destinations.get(flow.id) ?? {
        x: flow.stage === "PENDING" ? gate + 3 : flow.stage === "ADMITTED" ? gate + 128 + index % 5 * 14 : gate + 332,
        y: 65 + index % 5 * 10,
      };
      const from = prior.current.get(flow.id) ?? { x: Math.max(15, target.x - 19), y: target.y };
      return { flow, target, from, selected: mine.has(flow.id) };
    });
    let frame = 0;
    const started = performance.now();

    function draw(now: number) {
      if (!context || document.hidden) return;
      context.clearRect(0, 0, width, height);
      context.strokeStyle = "#284052";
      context.lineWidth = 1;
      for (let lane = 1; lane <= stops.length; lane++) {
        const x = 74 + (lane - 1) * 202;
        context.beginPath(); context.moveTo(x, 9); context.lineTo(x, height - 9); context.stroke();
      }
      context.setLineDash([3, 6]);
      for (const y of [60, 78, 96, 114]) {
        context.beginPath(); context.moveTo(18, y); context.lineTo(width - 18, y); context.stroke();
      }
      context.setLineDash([]);
      context.fillStyle = "#193745";
      context.fillRect(gate - 7, 42, 23, 89);
      context.strokeStyle = "#447b8c";
      context.strokeRect(gate - 7, 42, 23, 89);
      context.fillStyle = "#87c9de";
      context.font = "12px system-ui";
      for (const y of [72, 89, 106]) context.fillText("›", gate + 2, y);
      const current = new Map<string, Point>();
      const portion = reduce.matches ? 1 : Math.min(1, (now - started) / Math.max(1, interval));
      dots.forEach(({ flow, from, target, selected }, index) => {
        const x = from.x + portion * (target.x - from.x);
        const y = from.y + portion * (target.y - from.y);
        const shuffle = reduce.matches ? 0 : 2.7 * Math.sin(now / 370 + index * 0.42);
        current.set(flow.id, { x, y });
        context.beginPath();
        context.arc(x + shuffle, y, Math.min(4.1, 2.5 + flow.count / 10), 0, Math.PI * 2);
        context.fillStyle = selected ? colors.self : flow.stage === "EXPIRED" ? colors.expired : flow.stage === "ADMITTED" ? colors.admitted
          : flow.actor === "ACTUAL" ? colors.actual : colors.simulated;
        context.fill();
        if (selected) {
          context.beginPath(); context.arc(x + shuffle, y, 7, 0, Math.PI * 2); context.strokeStyle = colors.actual; context.stroke();
          context.fillText("나", x + 8, y - 6);
        }
      });
      prior.current = current;
      if (!reduce.matches) frame = requestAnimationFrame(draw);
    }
    function redraw() { cancelAnimationFrame(frame); if (!document.hidden) draw(performance.now()); }
    document.addEventListener("visibilitychange", redraw);
    reduce.addEventListener("change", redraw);
    redraw();
    return () => { cancelAnimationFrame(frame); document.removeEventListener("visibilitychange", redraw); reduce.removeEventListener("change", redraw); };
  }, [flows, total, interval, mine]);
  return <canvas ref={canvas} width={width} height={height} role="img" aria-label="대기열 입장 흐름">{summary}</canvas>;
}
