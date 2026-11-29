import { Activity, ArrowRight, ArrowUpRight, Clock3, Gauge, LockKeyhole, Play, Square, Users, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Countdown } from "../common/ui/indicators";
import { AdminRequestError, clock, int, readAdmin, trafficPresetLabels, type AdminApi, type AdminSchemas, useAdminData } from "./data";
import { CardTitle, LoadNotice, PageTitle, Tag } from "./parts";

type Preset = AdminSchemas["AdminTrafficPresetDraft"]["preset"];
type Draft = AdminSchemas["AdminTrafficDraft"];
type Command = { kind: "start"; draft: Draft } | { kind: "stop"; runId: string };
const presets = [
  { id: "NORMAL", title: trafficPresetLabels.NORMAL, description: "평소보다 조금 긴 대기열", target: 300, arrival: "초당 최대 15명 유입", Icon: Users },
  { id: "BUSY", title: trafficPresetLabels.BUSY, description: "명절 예매가 붐비는 시간대", target: 800, arrival: "초당 최대 45명 유입", Icon: Activity },
  { id: "OPENING", title: trafficPresetLabels.OPENING, description: "예매가 열리자마자 한꺼번에 몰리는 상황", target: 1500, arrival: "시작과 동시에 1,500명 유입", Icon: Zap },
] satisfies { id: Preset; title: string; description: string; target: number; arrival: string; Icon: typeof Users }[];

export function Traffic({ api, role, connected = false, showHolidayLink = !connected }: {
  api: AdminApi; role: AdminSchemas["AdminSession"]["role"]; connected?: boolean; showHolidayLink?: boolean;
}) {
  const [selection, setSelection] = useState<{runId: string | undefined; preset: Preset}>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{message: string; snapshot: string | null}>();
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/traffic/runs/current", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, 1000);
  const run = resource.kind === "ready" ? resource.data.run : undefined;
  const cooldown = resource.kind === "ready" ? resource.data.cooldownUntil : null;
  const active = run?.status === "RUNNING";
  const failed = run?.status === "STOPPED" && run.endReason === "FAILED";
  const canStart = resource.kind === "ready" && !resource.stale && !busy && !active && !cooldown;
  const custom = connected && role === "OWNER";
  const runPreset = presets.find((row) => row.id === run?.preset);
  const chosen = selection?.runId === run?.id ? selection?.preset : undefined;
  const demoDefault = import.meta.env.VITE_HOLIDAY_TRAFFIC_DEMO === "true";
  const preset = chosen ?? (demoDefault ? "BUSY" : runPreset?.id ?? "NORMAL");
  const displayedPreset = active ? run.preset : preset;
  const snapshot = JSON.stringify([run?.id, run?.status, run?.endReason, cooldown]);
  const freshSnapshot = resource.kind === "ready" && !resource.stale ? snapshot : undefined;
  const statusLabel = active ? "실행 중" : failed ? "대기열 장애"
    : run?.status === "STOPPED" ? "중지됨" : run?.status === "FINISHED" ? "완료됨" : "대기 중";
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (freshSnapshot === undefined) return;
    setError((previous) => {
      if (previous?.snapshot === null) return { ...previous, snapshot: freshSnapshot };
      return previous?.snapshot === freshSnapshot ? previous : undefined;
    });
  }, [freshSnapshot]);

  async function change(command: Command) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      if (command.kind === "stop") {
        readAdmin(await api.DELETE("/admin/traffic/runs/{runId}", { signal: controller.signal, params: { path: { runId: command.runId } } }));
      } else {
        readAdmin(await api.POST("/admin/traffic/runs", { signal: controller.signal, body: command.draft }));
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        const code = failure instanceof AdminRequestError ? failure.code : undefined;
        setError({ message: trafficError(failure), snapshot: code === "TRAFFIC_ALREADY_RUNNING" || code === "TRAFFIC_COOLDOWN" ? null : snapshot });
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { refresh(true); setBusy(false); }
    }
  }

  function startCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!custom || !canStart) return;
    const fields = new FormData(event.currentTarget);
    void change({ kind: "start", draft: {
      preset: "CUSTOM",
      targetWaiting: Number(fields.get("targetWaiting")),
      arrivalsPerSecond: Number(fields.get("arrivalsPerSecond")),
      abandonmentRate: Number(fields.get("abandonmentPercent")) / 100,
      durationSeconds: Number(fields.get("durationSeconds")),
    } });
  }

  return <>
    <PageTitle title="트래픽 생성" summary="가상 사용자를 투입해 명절 예매가 붐비는 상황을 체험하세요.">
      <Tag tone={active ? "mint" : failed ? "coral" : "neutral"}>{statusLabel}</Tag>
    </PageTitle>
    <div className="ops-stack">
      {resource.kind !== "ready" && <LoadNotice kind={resource.kind} refresh={refresh} />}
      {resource.kind === "ready" && resource.stale && <LoadNotice kind="failed" refresh={refresh} />}
      {failed && <p className="ops-error" role="status">대기열 문제로 실행이 멈췄어요. {cooldown ? "30초 뒤 다시 시작할 수 있어요." : "지금 다시 시작할 수 있어요."}</p>}
      {error && (error.snapshot === null || freshSnapshot === undefined || error.snapshot === freshSnapshot) && <p className="ops-error" role="alert">{error.message}</p>}
      <section className="ops-card ops-traffic">
        <CardTitle title="트래픽 프리셋" description="한 번에 하나씩, 최대 10분까지 실행할 수 있어요."><span className="ops-button ops-static"><Clock3 size={15} aria-hidden /> 최대 10분</span></CardTitle>
        <fieldset disabled={!canStart}><legend className="ops-sr">트래픽 프리셋 선택</legend>
          {presets.map(({ id, title, description, target, arrival, Icon }) => <label key={id} data-selected={displayedPreset === id}>
            <input type="radio" name="traffic-preset" value={id} checked={displayedPreset === id} onChange={() => setSelection({ runId: run?.id, preset: id })} />
            <span className="ops-icon-block"><Icon size={21} aria-hidden /></span><strong>{title}</strong><small>{description}</small>
            <div><b>{int.format(target)}</b> 명</div><p><Gauge size={14} aria-hidden /> {arrival}</p>
          </label>)}
        </fieldset>
        <footer>{cooldown && <p role="status">{clock(cooldown)} 이후에 다시 실행할 수 있어요.
          {connected && <> 남은 대기 시간 <Countdown endsAt={Date.parse(cooldown)} label="재실행까지 남은 시간" /></>}
        </p>}
          {!active && <button className="ops-button ops-primary" disabled={!canStart} onClick={() => void change({ kind: "start", draft: { preset } })}><Play size={16} aria-hidden /> 실행</button>}</footer>
      </section>
      {active && <section className="ops-card ops-traffic-run">
        <CardTitle title={runPreset ? `${runPreset.title} 프리셋 실행 중` : "세부 설정 실행 중"} description="실행한 설정이 대기열 관제에 반영돼요."><button className="ops-button ops-danger" disabled={busy} onClick={() => void change({ kind: "stop", runId: run.id })}><Square size={14} aria-hidden /> 중지</button></CardTitle>
        <div><dl><dt>남은 시간</dt><dd><Countdown endsAt={Date.parse(run.endsAt)} label="트래픽 남은 시간" /></dd></dl>
          <dl><dt>{connected ? "전체 대기 목표" : "가상 대기 목표"}</dt><dd>{int.format(run.targetWaiting)} <small>명</small></dd></dl>
          <Link to="/admin/queue" className="ops-button">대기열 관제로 바로 가기 <ArrowRight size={15} aria-hidden /></Link></div>
        <progress max={Math.max(1, (Date.parse(run.endsAt) - Date.parse(run.startedAt)) / 1000)} value={run.remainingSeconds} aria-label="트래픽 남은 시간" />
      </section>}
      <section className="ops-card ops-custom">
        <h2>{!custom && <LockKeyhole size={16} aria-hidden />} 세부 설정</h2>
        <p>{role === "DEMO" ? "공개 계정에서는 할 수 없어요. 운영자 계정 전용이에요." : custom
          ? "대기열 유입과 이탈을 설정할 수 있어요."
          : "이 화면에서는 트래픽 프리셋으로 실행할 수 있어요."}</p>
        {custom ? <form onSubmit={startCustom}>
          <fieldset disabled={!custom || !canStart} aria-label="세부 설정">
            <label>목표 대기 인원<input name="targetWaiting" type="number" min={1} max={1500} defaultValue={300} required /></label>
            <label>초당 추가 인원<input name="arrivalsPerSecond" type="number" min={1} max={45} defaultValue={15} required /></label>
            <label>이탈 비율 (%)<input name="abandonmentPercent" type="number" min={0} max={100} defaultValue={10} required /></label>
            <label>지속 시간 (초)<input name="durationSeconds" type="number" min={1} max={600} defaultValue={600} required /></label>
            <button className="ops-button ops-primary" type="submit">세부 설정으로 실행</button>
          </fieldset>
        </form> : <fieldset disabled aria-label="세부 설정">
          <label>목표 대기 인원<input placeholder="명" /></label><label>초당 추가 인원<input placeholder="명/초" /></label>
          <label>이탈 비율<input placeholder="%" /></label><label>지속 시간<input placeholder="분" /></label>
          {!connected && <label>좌석 구매<select><option>사용 여부</option></select></label>}
        </fieldset>}
      </section>
      {showHolidayLink && <section className="ops-card ops-holiday-link">
        <span className="ops-icon-block"><ArrowUpRight size={20} aria-hidden /></span><div><h2>다른 탭에서 명절 예매에 들어가 직접 체험해 보세요.</h2><p>/holiday</p></div>
        <a href="/holiday" target="_blank" rel="noopener" className="ops-button">명절 예매 열기 <ArrowUpRight size={15} aria-hidden /></a>
      </section>}
    </div>
  </>;
}

function trafficError(failure: unknown): string {
  switch (failure instanceof AdminRequestError ? failure.code : undefined) {
    case "TRAFFIC_COOLDOWN": return "다음 프리셋을 실행하기까지 잠시 기다려 주세요.";
    case "TRAFFIC_ALREADY_RUNNING": return "이미 실행 중인 트래픽이 있어요.";
    case "DEMO_FORBIDDEN": return "공개 계정에서는 프리셋만 실행할 수 있어요.";
    case "TRAFFIC_RUN_NOT_FOUND": return "지금 실행 중인 트래픽을 다시 확인해 주세요.";
    case "INVALID_REQUEST": return "실행 설정이 서버에서 허용하는 범위를 벗어났어요.";
    default: return "트래픽 상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.";
  }
}
