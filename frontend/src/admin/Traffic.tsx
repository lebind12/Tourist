import { Activity, ArrowRight, ArrowUpRight, Clock3, Gauge, LockKeyhole, Play, Square, Users, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Countdown } from "../common/ui/indicators";
import { AdminRequestError, clock, int, readAdmin, type AdminApi, type AdminSchemas, useAdminData } from "./data";
import { CardTitle, LoadNotice, PageTitle, Tag } from "./parts";

type Preset = AdminSchemas["AdminTrafficPresetDraft"]["preset"];
const presets = [
  { id: "NORMAL", title: "보통", description: "평소보다 조금 긴 대기열", target: 300, arrival: "초당 15명씩 유입", Icon: Users },
  { id: "BUSY", title: "혼잡", description: "명절 예매가 붐비는 시간대", target: 800, arrival: "초당 45명씩 유입", Icon: Activity },
  { id: "OPENING", title: "오픈 직후", description: "예매가 열리자마자 한꺼번에 몰리는 상황", target: 1500, arrival: "시작과 동시에 1,500명 유입", Icon: Zap },
] satisfies { id: Preset; title: string; description: string; target: number; arrival: string; Icon: typeof Users }[];

export function Traffic({ api, role }: { api: AdminApi; role: AdminSchemas["AdminSession"]["role"] }) {
  const [preset, setPreset] = useState<Preset>("NORMAL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/traffic/runs/current", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, 1000);
  const run = resource.kind === "ready" ? resource.data.run : undefined;
  const cooldown = resource.kind === "ready" ? resource.data.cooldownUntil : null;
  const active = run?.status === "RUNNING";
  const ready = resource.kind === "ready" && !busy;
  const presetName = presets.find((row) => row.id === run?.preset)?.title ?? "세부 설정";
  useEffect(() => () => request.current?.abort(), []);

  async function change(runId?: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      if (runId) readAdmin(await api.DELETE("/admin/traffic/runs/{runId}", { signal: controller.signal, params: { path: { runId } } }));
      else readAdmin(await api.POST("/admin/traffic/runs", { signal: controller.signal, body: { preset } }));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof AdminRequestError && failure.code === "TRAFFIC_COOLDOWN"
        ? "다음 프리셋을 실행하기까지 잠시 기다려 주세요." : "트래픽 상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { refresh(); setBusy(false); }
    }
  }

  return <>
    <PageTitle title="트래픽 생성" summary="가상 사용자를 투입해 명절 예매가 붐비는 상황을 체험하세요.">
      <Tag tone={active ? "mint" : "neutral"}>{active ? "실행 중" : run?.status === "STOPPED" ? "중지됨" : run?.status === "FINISHED" ? "실행 종료" : "대기 중"}</Tag>
    </PageTitle>
    <div className="ops-stack">
      {resource.kind !== "ready" && <LoadNotice kind={resource.kind} refresh={refresh} />}
      {resource.kind === "ready" && resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      <section className="ops-card ops-traffic">
        <CardTitle title="트래픽 프리셋" description="한 번에 하나씩, 최대 10분까지 실행할 수 있어요."><span className="ops-button ops-static"><Clock3 size={15} aria-hidden /> 최대 10분</span></CardTitle>
        <fieldset disabled={!ready || active || Boolean(cooldown)}><legend className="ops-sr">트래픽 프리셋 선택</legend>
          {presets.map(({ id, title, description, target, arrival, Icon }) => <label key={id} data-selected={(active ? run.preset : preset) === id}>
            <input type="radio" name="traffic-preset" value={id} checked={(active ? run.preset : preset) === id} onChange={() => setPreset(id)} />
            <span className="ops-icon-block"><Icon size={21} aria-hidden /></span><strong>{title}</strong><small>{description}</small>
            <div><b>{int.format(target)}</b> 명</div><p><Gauge size={14} aria-hidden /> {arrival}</p>
          </label>)}
        </fieldset>
        <footer>{cooldown && <p role="status">{clock(cooldown)} 이후에 다시 실행할 수 있어요.</p>}
          {!active && <button className="ops-button ops-primary" disabled={!ready || Boolean(cooldown)} onClick={() => void change()}><Play size={16} aria-hidden /> 실행</button>}</footer>
        {error && <p className="ops-error" role="alert">{error}</p>}
      </section>
      {active && <section className="ops-card ops-traffic-run">
        <CardTitle title={`${presetName} 프리셋 실행 중`} description="실행한 설정이 대기열 관제에 반영돼요."><button className="ops-button ops-danger" disabled={busy} onClick={() => void change(run.id)}><Square size={14} aria-hidden /> 중지</button></CardTitle>
        <div><dl><dt>남은 시간</dt><dd><Countdown endsAt={Date.parse(run.endsAt)} label="트래픽 남은 시간" /></dd></dl>
          <dl><dt>가상 대기 목표</dt><dd>{int.format(run.targetWaiting)} <small>명</small></dd></dl>
          <Link to="/admin/queue" className="ops-button">대기열 관제로 바로 가기 <ArrowRight size={15} aria-hidden /></Link></div>
        <progress max={Math.max(1, (Date.parse(run.endsAt) - Date.parse(run.startedAt)) / 1000)} value={run.remainingSeconds} aria-label="트래픽 남은 시간" />
      </section>}
      <section className="ops-card ops-custom">
        <h2><LockKeyhole size={16} aria-hidden /> 세부 설정</h2>
        <p>{role === "DEMO" ? "공개 계정에서는 할 수 없어요. 운영자 계정 전용이에요." : "이 화면에서는 트래픽 프리셋으로 실행할 수 있어요."}</p>
        <fieldset disabled aria-label="세부 설정">
          <label>목표 대기 인원<input placeholder="명" /></label><label>초당 추가 인원<input placeholder="명/초" /></label>
          <label>이탈 비율<input placeholder="%" /></label><label>지속 시간<input placeholder="분" /></label>
          <label>좌석 구매<select><option>사용 여부</option></select></label>
        </fieldset>
      </section>
      <section className="ops-card ops-holiday-link">
        <span className="ops-icon-block"><ArrowUpRight size={20} aria-hidden /></span><div><h2>다른 탭에서 명절 예매에 들어가 직접 체험해 보세요.</h2><p>/holiday</p></div>
        <a href="/holiday" target="_blank" rel="noopener" className="ops-button">명절 예매 열기 <ArrowUpRight size={15} aria-hidden /></a>
      </section>
    </div>
  </>;
}
