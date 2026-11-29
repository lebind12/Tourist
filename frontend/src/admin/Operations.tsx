import { ArrowUpRight, CalendarDays, LockKeyhole, RotateCcw } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";
import { createApiClient } from "../api/client";
import { calendarDate, clock, date, int, readAdmin, type AdminApi, type AdminSchemas, useAdminData, won } from "./data";
import { CardTitle, Drawer, LoadNotice, PageTitle, Tag } from "./parts";

function Table({ columns, rows }: { columns: string[]; rows: { id: string; cells: ReactNode[] }[] }) {
  return <div className="ops-table-wrap"><table className="ops-table">
    <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.length ? rows.map(({ id, cells }) => <tr key={id}>{cells.map((cell, index) => <td key={columns[index]}>{cell}</td>)}</tr>)
      : <tr><td colSpan={columns.length}>표시할 항목이 없어요.</td></tr>}</tbody>
  </table></div>;
}

export function Payments({ api }: { api: AdminApi }) {
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/payments", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, 2000);
  return <><PageTitle title="숙소 결제·대사" summary="숙소 결제 결과에 따라 예약을 확정하거나 객실 홀드를 해제해요.">
    <span className="ops-button ops-static"><RotateCcw size={15} aria-hidden /> 대사 배치 결과</span></PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <div className="ops-stack">
      {resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      <PaymentContent data={resource.data} />
    </div>}
  </>;
}

function PaymentContent({ data }: { data: AdminSchemas["AdminPayments"] }) {
  const { counts, unknown, reconciliations, compensations } = data;
  return <>
    <section className="ops-card"><CardTitle title="결제 상태 흐름" description="결과를 확인하는 동안 객실 홀드를 유지해요."><Tag tone="blue">결과 불명 → 대사 배치 → 확정</Tag></CardTitle>
      <PaymentFlow counts={counts} />
    </section>
    <div className="ops-split">
      <section className="ops-card"><CardTitle title={`결과 불명 건 (${unknown.length})`} description="승인 결과 확인을 기다리는 예약" />
        <Table columns={["예약 번호", "금액", "확인 시작", "사유"]} rows={unknown.map((row) => ({ id: row.id, cells: [<strong>{row.reservationId}</strong>, won(row.amount), clock(row.checkingSince), row.reason] }))} />
      </section>
      <section className="ops-card"><CardTitle title="최근 대사 배치" description="대사 배치 실행 결과" />
        <Table columns={["실행 시각", "처리", "확정", "취소", "미확인"]} rows={reconciliations.map((row) => ({ id: row.at, cells: [clock(row.at), row.checked, row.confirmed, row.cancelled, row.remaining] }))} />
      </section>
    </div>
    <section className="ops-card"><CardTitle title="보상 처리 내역" description="대사 결과에 따라 적용한 후속 조치" />
      <Table columns={["예약 번호", "처리 시각", "대사 결과", "후속 조치", "처리 금액"]} rows={compensations.map((row) => ({ id: row.reservationId + row.at, cells: [
        row.reservationId, clock(row.at), row.reason, row.action === "HOLD_RELEASED" ? "예약 만료 · 객실 홀드 해제" : "환불", won(row.amount),
      ] }))} />
    </section>
  </>;
}

function PaymentFlow({ counts }: { counts: AdminSchemas["AdminPaymentCounts"] }) {
  const arrow = useId();
  const nodes = [
    { x: 30, y: 76, title: "결제 대기", count: counts.pending, tone: "blue" },
    { x: 231, y: 76, title: "결제 확인 중", count: counts.checking, tone: "amber" },
    { x: 432, y: 25, title: "대사 배치", tone: "blue" },
    { x: 668, y: 25, title: "확정", count: counts.confirmed, tone: "mint" },
    { x: 668, y: 87, title: "만료", count: counts.expired, tone: "coral" },
    { x: 668, y: 149, title: "취소", count: counts.cancelled, tone: "blue" },
  ];
  return <svg className="ops-payment-flow" viewBox="0 0 834 204" role="img" aria-label="결제 상태 흐름">
    <desc>{nodes.map(({ title, count }) => count === undefined ? title : `${title} ${int.format(count)}건`).join(", ")}</desc>
    <defs><marker id={arrow} viewBox="0 0 8 8" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M1 1l5 3-5 3" fill="none" stroke="#87c9de" /></marker></defs>
    <g fill="none" stroke="#6b97ac" markerEnd={`url(#${arrow})`}>
      <path d="M165 100H229" /><path d="M366 100H395V49H430" /><path d="M567 49H666" /><path d="M366 108H666" /><path d="M366 119H395V173H666" />
    </g>
    {nodes.map(({ x, y, title, count, tone }) => <g key={title} data-tone={tone} transform={`translate(${x} ${y})`}>
      <rect width="135" height="48" rx="7" /><text x="12" y="21">{title}</text><text className="ops-flow-count" x="12" y="37">{count === undefined ? "승인 결과 확인" : `${int.format(count)}건`}</text>
    </g>)}
  </svg>;
}

const eventStatus = { UPCOMING: { label: "예정", tone: "blue" }, OPEN: { label: "진행", tone: "mint" }, CLOSED: { label: "종료", tone: "neutral" } };
const holidayCatalog = createApiClient();

function readOnlyEvent(event: AdminSchemas["HolidayEvent"]): AdminSchemas["AdminEvent"] {
  return { event, editable: false, restrictedReason: "로컬 관제 토큰으로는 행사를 조회할 수 있어요." };
}

export function Events({ api, role, publicCatalog }: { api: AdminApi; role: AdminSchemas["AdminSession"]["role"]; publicCatalog: boolean }) {
  const [selected, setSelected] = useState<string>();
  const reasonId = useId();
  const load = useCallback(async (signal: AbortSignal) => publicCatalog
    ? { items: readAdmin(await holidayCatalog.GET("/holiday/events", { signal })).items.map(readOnlyEvent) }
    : readAdmin(await api.GET("/admin/events", { signal })), [api, publicCatalog]);
  const { resource, refresh } = useAdminData(load);
  const rows = resource.kind === "ready" ? resource.data.items : [];
  return <>
    <PageTitle title="행사 관리" summary="명절 특별 예매의 오픈 일정과 대상 노선을 확인하세요.">
      <span className="ops-restricted" tabIndex={0}><button className="ops-button" disabled aria-describedby={reasonId}><LockKeyhole size={15} aria-hidden /> 새 행사 등록</button>
        <span id={reasonId} role="tooltip">{role === "DEMO" ? "공개 계정에서는 할 수 없어요. 운영자 계정 전용이에요." : "행사 등록은 서버 시드에서 할 수 있어요."}</span></span>
    </PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <section className="ops-card">
      <CardTitle title={`명절 행사 (${rows.length})`} description="표의 일정은 한국 표준시 기준이에요."><span className="ops-button ops-static"><CalendarDays size={15} aria-hidden /> 예매 일정</span></CardTitle>
      <Table columns={["행사 이름", "오픈 일시", "대상 기간", "대상 노선", "상태", "보기"]} rows={rows.map(({ event }) => ({ id: event.id, cells: [
        <div className="ops-table-title"><strong>{event.name}</strong><small>{event.id}</small></div>, `${date(event.opensAt)} ${clock(event.opensAt)}`,
        `${calendarDate(event.travelFrom)} – ${calendarDate(event.travelTo)}`, [...new Set(event.routes.map(({ from, to }) => `${from} → ${to}`))].join(" · "),
        <Tag tone={eventStatus[event.status].tone}>{eventStatus[event.status].label}</Tag>,
        <button className="ops-button" aria-label={`${event.name} 상세 보기`} onClick={() => setSelected(event.id)}>상세 보기 <ArrowUpRight size={14} aria-hidden /></button>,
      ] }))} />
    </section>}
    {selected && <EventDetail key={selected} api={api} publicCatalog={publicCatalog} id={selected} initialName={rows.find(({ event }) => event.id === selected)?.event.name} close={() => setSelected(undefined)} deleted={() => { setSelected(undefined); refresh(); }} />}
  </>;
}

function EventDetail({ api, publicCatalog, id, initialName, close, deleted }: { api: AdminApi; publicCatalog: boolean; id: string; initialName?: string; close: () => void; deleted: () => void }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const options = { signal, params: { path: { eventId: id } } };
    return publicCatalog
      ? readOnlyEvent(readAdmin(await holidayCatalog.GET("/holiday/events/{eventId}", options)))
      : readAdmin(await api.GET("/admin/events/{eventId}", options));
  }, [api, publicCatalog, id]);
  const { resource, refresh } = useAdminData(load);
  const [deletion, setDeletion] = useState<"idle" | "confirm" | "saving" | "failed">("idle");

  async function remove() {
    setDeletion("saving");
    try {
      const response = await api.DELETE("/admin/events/{eventId}", { params: { path: { eventId: id } } });
      if (response.response.ok) { deleted(); return; }
    } catch {
      // The drawer remains open so the operator can retry.
    }
    setDeletion("failed");
  }

  return <Drawer title={initialName ?? "행사 상세"} close={close}>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <div className="ops-event-detail">
      <dl><dt>오픈 일시</dt><dd>{date(resource.data.event.opensAt)} {clock(resource.data.event.opensAt)}</dd>
        <dt>대상 기간</dt><dd>{calendarDate(resource.data.event.travelFrom)} – {calendarDate(resource.data.event.travelTo)}</dd>
        <dt>1인 예매 제한</dt><dd>{resource.data.event.maxSeats}매</dd><dt>대상 노선</dt>
        <dd><ul>{resource.data.event.routes.map(({ from, to, mode }) => <li key={`${mode}/${from}/${to}`}>{from} → {to}</li>)}</ul></dd></dl>
      {resource.data.editable && (deletion === "idle"
        ? <button className="ops-button" onClick={() => setDeletion("confirm")}>행사 삭제</button>
        : <div><p>이 행사를 삭제할까요?</p>
          {deletion === "failed" && <p role="alert">행사를 삭제하지 못했어요. 다시 시도해 주세요.</p>}
          <button className="ops-button" disabled={deletion === "saving"} onClick={remove}>삭제 확인</button>
          <button className="ops-button" disabled={deletion === "saving"} onClick={() => setDeletion("idle")}>취소</button>
        </div>)}
      {!resource.data.editable && <div><button className="ops-button" disabled aria-describedby="ops-event-restriction"><LockKeyhole size={15} aria-hidden /> 행사 삭제</button>
        <p id="ops-event-restriction">{resource.data.restrictedReason ?? "운영자 계정 전용이에요."}</p></div>}
    </div>}
  </Drawer>;
}
