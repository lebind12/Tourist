import { ChevronDown, FlaskConical, GitCompare, Play, Save } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { clock, int, useAdminData } from "./data";
import { LoadNotice, PageTitle, Tag } from "./parts";
import { localLab, runLab, stageNames, traceApi, type LabRequest, type Stage } from "./trace-api";
import "./trace.css";

const stateTone = { ok: "mint", failed: "amber", error: "coral", skipped: "blue" };
const stateLabel = { ok: "완료", failed: "검증 실패", error: "오류", skipped: "건너뜀" };

function text(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

function tokens(stage: Stage) {
  const { inputTokens, outputTokens, thoughtTokens } = stage.summary;
  return (inputTokens ?? 0) + (outputTokens ?? 0) + (thoughtTokens ?? 0);
}

function TracePanel({ stages }: { stages: Stage[] }) {
  const total = stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  const model = stages.find(({ name }) => name === "model");
  const outcome = stages.find(({ name }) => name === "outcome");
  const answer = text(outcome?.details?.answer);
  const citations = outcome?.summary.citationNumbers ?? [];
  const calls = stages.reduce((sum, { summary }) => sum + (summary.calls ?? 0), 0);
  let elapsed = 0;
  return <div className="trace-panel">
    {answer && <div className="trace-answer"><strong>챗봇 답변</strong><p>{answer}</p>
      {citations.length > 0 && <small>근거 규정 {citations.join(", ")}</small>}
    </div>}
    <div className="trace-totals">
      <span>단계 합계 <strong>{int.format(total)} ms</strong></span>
      <span>모델 토큰 <strong>{int.format(model ? tokens(model) : 0)}</strong></span>
      <span>Vertex 호출 <strong>{calls}회</strong></span>
    </div>
    <ol className="trace-waterfall" aria-label="단계별 지연">
      {stages.map((stage) => {
        const offset = elapsed;
        elapsed += stage.durationMs;
        return <li key={stage.name}>
          <span>{stageNames[stage.name]}</span>
          <div className="trace-track"><i data-status={stage.status} style={{
            left: `${total ? offset * 100 / total : 0}%`,
            width: `${total ? stage.durationMs * 100 / total : 0}%`,
          }} /></div><time>{int.format(stage.durationMs)} ms</time>
        </li>;
      })}
    </ol>
    <ol className="trace-chain" aria-label="추적 단계">
      {stages.map((stage) => {
        const { thoughtSummary, ...detail } = stage.details ?? {};
        const rankings = stage.summary.rankings ?? [];
        return <li key={stage.name}><details className="trace-step ops-card" data-status={stage.status}>
          <summary>
            <div><strong>{stageNames[stage.name]}</strong><small>{int.format(stage.durationMs)} ms
              {tokens(stage) > 0 && ` · ${int.format(tokens(stage))} 토큰`}</small></div>
            <Tag tone={stateTone[stage.status]}>{stateLabel[stage.status]}</Tag><ChevronDown size={15} aria-hidden />
          </summary>
          <div className="trace-step-body">
            {rankings.length > 0 && <ol className="trace-ranks" aria-label="검색 순위">
              {rankings.map((rank) => <li key={rank.number}><span>{rank.rank}. 규정 {rank.number} {rank.title}</span>
                <div className="trace-track"><i style={{ width: `${Math.max(0, rank.score ?? 0) * 100}%` }} /></div>
                <output>{rank.score === null ? "—" : rank.score.toFixed(3)}</output></li>)}
            </ol>}
            {text(thoughtSummary) && <details className="trace-thought">
              <summary>모델이 제공한 생각 요약</summary><p>{text(thoughtSummary)}</p>
            </details>}
            {stage.name === "model" && stage.details && !text(thoughtSummary) && <p>이 응답에 생각 요약이 없어요.</p>}
            {stage.name === "grounding" && text(detail.reason) && <p>{text(detail.reason)}</p>}
            {stage.name === "model" && stage.status !== "skipped" && <p>
              {text(stage.summary.model)} · {text(stage.summary.region)} · 생각 예산 {text(stage.summary.thinkingLevel)}
            </p>}
            {stage.details && <pre>{JSON.stringify(detail, null, 2)}</pre>}
            {!stage.details && stage.status !== "skipped" && <p>공개 관리 화면에서는 원문을 가려요.</p>}
          </div>
        </details></li>;
      })}
    </ol>
  </div>;
}

export function TraceExplorer({ token }: { token: string }) {
  const [query, setQuery] = useSearchParams();
  const messageId = query.get("messageId") ?? undefined;
  const traceId = query.get("traceId") ?? undefined;
  const load = useCallback(async (signal: AbortSignal) => {
    const api = traceApi(token);
    if (traceId) {
      const { data } = await api.GET("/admin/support-traces/{traceId}", { params: { path: { traceId } }, signal });
      if (!data) throw new Error("Trace unavailable");
      return { items: [data], detail: data };
    }
    const { data } = await api.GET("/admin/support-traces", { params: { query: { messageId } }, signal });
    if (!data) throw new Error("Trace list unavailable");
    if (messageId && data.items[0]) {
      const result = await api.GET("/admin/support-traces/{traceId}", {
        params: { path: { traceId: data.items[0].id } }, signal,
      });
      return { items: data.items, detail: result.data };
    }
    return { items: data.items, detail: undefined };
  }, [token, messageId, traceId]);
  const { resource, refresh } = useAdminData(load);

  return <>
    <PageTitle title="LLM 추적" summary="질문을 받은 뒤 어떤 조항을 찾고 무엇을 확인했는지 살펴보세요.">
      {(messageId || traceId) && <Link className="ops-button" to="/admin/support-traces">전체 추적</Link>}
    </PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <>
      {resource.data.items.length === 0 && <p className="ops-notice">저장된 추적이 없어요.</p>}
      {!resource.data.detail && <ul className="trace-list">
        {resource.data.items.map((item) => <li key={item.id}>
          <button className="ops-button" onClick={() => setQuery({ traceId: item.id })}>
            <time dateTime={item.createdAt}>{clock(item.createdAt)}</time>
            {item.question ?? (item.conversationId ? `상담 #${item.conversationId}` : "질의 실험")}
          </button>
        </li>)}
      </ul>}
      {resource.data.detail && <>
        {resource.data.detail.question && <p className="trace-question">{resource.data.detail.question}</p>}
        <TracePanel stages={resource.data.detail.stages} />
      </>}
    </>}
  </>;
}

type Run = { question: string; id: string; stages: Stage[]; state: "running" | "done" | "failed" };
type Options = NonNullable<LabRequest["settings"]>;

function Draft({ token, run }: { token?: string; run: Run }) {
  const [expected, setExpected] = useState("");
  const [articles, setArticles] = useState("");
  const [status, setStatus] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    const numbers = articles.trim().split(/[,\s]+/).filter(Boolean);
    if (numbers.some((number) => !/^\d+\.\d+$/.test(number))) {
      setStatus("조항 번호를 4.2처럼 입력해 주세요.");
      return;
    }
    try {
      const { response } = await traceApi(token).PUT("/admin/support-lab/runs/{traceId}/evaluation-question", {
        params: { path: { traceId: run.id } }, body: { expected: expected.trim(), articles: numbers },
      });
      setStatus(response.ok ? "평가 문항 초안을 저장했어요." : "초안을 저장할 수 없어요.");
    } catch { setStatus("초안을 저장할 수 없어요."); }
  }
  return <details className="trace-draft">
    <summary><Save size={15} aria-hidden /> 평가 문항 초안으로 저장</summary>
    <form onSubmit={(event) => void save(event)}>
      <label>정답 요지<input value={expected} onChange={(event) => setExpected(event.target.value)} required maxLength={1000} /></label>
      <label>정답 조항 번호<input value={articles} onChange={(event) => setArticles(event.target.value)} placeholder="4.2, 4.5" /></label>
      <button className="ops-button" disabled={!expected.trim()}>초안 저장</button><p role="status">{status}</p>
    </form>
  </details>;
}

export function SupportLab({ token }: { token?: string }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<Options>({ k: 5, maxOutputTokens: 1024, thinkingLevel: "LOW", blocking: false });
  const [runs, setRuns] = useState<Run[]>([]);
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const busy = runs.at(-1)?.state === "running";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (request.current || !question.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setRuns((previous) => [...previous.slice(-1), { question: question.trim(), id: "", stages: [], state: "running" }]);
    function update(change: (run: Run) => Run) {
      setRuns((previous) => previous.map((run, index) => index === previous.length - 1 ? change(run) : run));
    }
    try {
      await runLab({ question: question.trim(), settings: options }, token, controller.signal, (event) => {
        if (event.type === "start") update((run) => ({ ...run, id: event.traceId }));
        if (event.type === "stage") update((run) => ({ ...run, stages: [...run.stages, event.stage] }));
        if (event.type === "done") update((run) => ({ ...run, stages: event.stages, state: "done" }));
      });
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "추적을 완료할 수 없어요.");
        update((run) => ({ ...run, state: "failed" }));
      }
    } finally {
      request.current = null;
    }
  }

  return <>
    <PageTitle title="질의 실험실" summary="같은 질문으로 검색 개수나 모델 설정을 바꾸고 두 결과를 비교하세요.">
      {localLab && <Tag tone="mint">로컬 개발</Tag>}
    </PageTitle>
    <form className="trace-form ops-card" onSubmit={(event) => void submit(event)}>
      <label>질문<textarea required maxLength={2000} rows={3} value={question}
        onChange={(event) => setQuestion(event.target.value)} placeholder="설 열차표 취소하면 수수료 있어요?" /></label>
      <div className="trace-options">
        <label>검색 조항 수<input type="number" min={1} max={15} required value={options.k}
          onChange={(event) => setOptions({ ...options, k: event.target.valueAsNumber })} /></label>
        <label>온도<input type="number" min={0} max={2} step={0.1} placeholder="모델 기본값" value={options.temperature ?? ""}
          onChange={(event) => setOptions({ ...options, temperature: event.target.value === "" ? null : event.target.valueAsNumber })} /></label>
        <label>최대 출력 토큰<input type="number" min={256} max={8192} required value={options.maxOutputTokens}
          onChange={(event) => setOptions({ ...options, maxOutputTokens: event.target.valueAsNumber })} /></label>
        <label>생각 예산<select value={options.thinkingLevel} onChange={(event) => {
          const value = event.target.value;
          if (value === "LOW" || value === "MEDIUM" || value === "HIGH") setOptions({ ...options, thinkingLevel: value });
        }}><option value="LOW">낮음</option><option value="MEDIUM">중간</option><option value="HIGH">높음</option></select></label>
        <label className="trace-checkbox"><input type="checkbox" checked={options.blocking ?? false}
          onChange={(event) => setOptions({ ...options, blocking: event.target.checked })} /> 동기 호출 장애 주입</label>
      </div>
      <button className="ops-button ops-primary" disabled={busy || !question.trim()}><Play size={15} aria-hidden />
        {busy ? "실행 중…" : "질문 실행"}</button>
      {busy && <span role="status">단계를 기록하고 있어요.</span>}
      {error && <p role="alert" className="ops-error">{error}</p>}
    </form>
    {runs.length > 1 && <button className="ops-button trace-compare" onClick={() => setCompare(!compare)} aria-pressed={compare}>
      <GitCompare size={16} aria-hidden /> 두 실행 비교
    </button>}
    <div className={compare && runs.length > 1 ? "trace-runs trace-pair" : "trace-runs"}>
      {(compare ? runs : runs.slice(-1)).map((run, index) => <section className="trace-run" key={run.id || "running"}
        aria-label={`실행 ${index + 1}`}>
        <header><FlaskConical size={16} aria-hidden /><h2>{run.question}</h2></header>
        {run.id && <p className="trace-id">추적 ID <code>{run.id}</code></p>}
        <TracePanel stages={run.stages} />
        {run.state === "done" && <Draft key={run.id} token={token} run={run} />}
      </section>)}
    </div>
  </>;
}
