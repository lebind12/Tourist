import { ArrowUpRight, CalendarDays, ChevronRight, ThumbsDown, ThumbsUp } from "lucide-react";
import { useCallback, useState } from "react";
import { Chart } from "./Chart";
import { Link } from "react-router";
import { clock, int, percent, readAdmin, type AdminApi, type AdminSchemas, useAdminData } from "./data";
import { CardTitle, Drawer, LoadNotice, PageTitle, Tag } from "./parts";

type Selection = { kind: "wrong" } | { kind: "disliked"; item: AdminSchemas["AdminDislikedAnswer"] };
const dayLabel = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

export function Metrics({ api }: { api: AdminApi }) {
  const [selected, setSelected] = useState<Selection>();
  const load = useCallback(async (signal: AbortSignal) => readAdmin(await api.GET("/admin/bot-metrics", { signal })), [api]);
  const { resource, refresh } = useAdminData(load, 2000);
  const data = resource.kind === "ready" ? resource.data : undefined;
  const disliked = selected?.kind === "disliked" ? selected.item : undefined;
  return <>
    <PageTitle title="챗봇 지표" summary="상담 결과, 사용자 반응, 규정 답변 평가를 확인하세요.">{data && <span className="ops-button ops-static"><CalendarDays size={16} aria-hidden /> 최근 {data.windowDays}일</span>}</PageTitle>
    {resource.kind !== "ready" ? <LoadNotice kind={resource.kind} refresh={refresh} /> : <MetricContent data={resource.data} choose={setSelected} />}
    {selected?.kind === "wrong" && data && <Drawer title="틀린 문항" close={() => setSelected(undefined)}>
      <p className="ops-drawer-intro"><Tag tone="coral">오답률 {percent.format(data.evaluation.errorRate)}</Tag> 평가 세트 {data.evaluation.questionCount}문항 중 {data.evaluation.wrongCount}문항</p>
      {data.evaluation.wrongQuestions.map((item) => <details className="ops-wrong" key={item.id}>
        <summary><span>{item.id}</span><strong>{item.question}</strong><ChevronRight size={17} aria-hidden /></summary>
        <dl><dt>기대 답</dt><dd>{item.expected}</dd><dt>챗봇 답</dt><dd>{item.answer}</dd><dt>기준 조항</dt><dd><Citations rows={item.citations} /></dd></dl>
      </details>)}
    </Drawer>}
    {disliked && <Drawer title="싫어요 받은 답변" close={() => setSelected(undefined)}>
      <p className="ops-drawer-intro"><Tag tone="coral">싫어요</Tag> 대화 #{disliked.conversationId}</p>
      {"message" in disliked
        ? <dl className="ops-answer"><dt>질문</dt><dd>{disliked.question || "질문 원문이 없어요."}</dd>
          <dt>챗봇 답변 원문</dt><dd>{disliked.message.text}</dd><dt>근거 조항</dt><dd><Citations rows={disliked.message.citations} /></dd></dl>
        : <p>{disliked.question}</p>}
      <Link className="ops-text-button" to={`/admin/support-traces?messageId=${encodeURIComponent("message" in disliked ? disliked.message.id : disliked.messageId)}`}>추적 보기</Link>
    </Drawer>}
  </>;
}

function Citations({ rows }: { rows: AdminSchemas["SupportCitation"][] }) {
  return rows.length ? <ul className="ops-metric-citations">{rows.map((row) => <li key={row.id}><strong>{row.article}</strong><p>{row.text}</p></li>)}</ul> : <p>첨부된 조항이 없어요.</p>;
}

function MetricContent({ data, choose }: { data: AdminSchemas["AdminBotMetrics"]; choose: (item: Selection) => void }) {
  const { reactions, evaluation, trend } = data;
  const likeRate = reactions.likes + reactions.dislikes > 0 ? 1 - reactions.dislikeRate : 0;
  const step = 25 * Math.ceil(Math.max(1, ...trend.map((row) => row.handoffRate)));
  return <div className="ops-stack">
    <section className="ops-card ops-stat-strip">
      <div><h2>자동 해결률</h2><strong className="ops-mint">{percent.format(data.autoResolutionRate)}</strong><p>챗봇이 답변을 마친 상담</p></div>
      <div><h2>상담원 인계율</h2><strong className="ops-blue">{percent.format(data.handoffRate)}</strong><p>상담원에게 넘어간 상담</p></div>
    </section>
    <div className="ops-split">
      <section className="ops-card ops-metric"><CardTitle title="평가 세트 오답률" description="기준 답과 비교한 자동 채점"><ArrowUpRight size={16} aria-hidden /></CardTitle>
        {evaluation.questionCount > 0 ? <>
          <div><strong className="ops-coral">{percent.format(evaluation.errorRate)}</strong> <span>{int.format(evaluation.questionCount)}문항 중 {int.format(evaluation.wrongCount)}문항 오답</span></div>
          <meter className="ops-meter" min={0} max={1} value={evaluation.errorRate} aria-label="평가 세트 오답률" />
          <button className="ops-text-button" onClick={() => choose({ kind: "wrong" })}>틀린 문항 보기 <ChevronRight size={15} aria-hidden /></button>
        </> : <p className="ops-notice">평가 결과 없음</p>}
      </section>
      <section className="ops-card ops-metric"><CardTitle title="사용자 반응" description="실제 사용자가 남긴 좋아요와 싫어요"><ThumbsUp size={16} aria-hidden /></CardTitle>
        <div className="ops-reaction-stats"><span><ThumbsUp size={15} aria-hidden /> <strong className="ops-mint">{percent.format(likeRate)}</strong> 좋아요</span>
          <span><ThumbsDown size={15} aria-hidden /> <strong className="ops-coral">{percent.format(reactions.dislikeRate)}</strong> 싫어요</span></div>
        <div className="ops-reaction-track" style={{ background: reactions.likes + reactions.dislikes ? "var(--color-coral)" : "var(--color-line)" }} aria-hidden><i style={{ width: percent.format(likeRate) }} /></div>
        <p>좋아요 {int.format(reactions.likes)}건 · 싫어요 {int.format(reactions.dislikes)}건</p>
      </section>
    </div>
    <section className="ops-card"><CardTitle title="일별 추이" description={`최근 ${data.windowDays}일 지표`} />
      <Chart title="일별 챗봇 지표" labels={trend.map(({ date }) => dayLabel(date))}
        ticks={[0, step, 2 * step, 3 * step, 4 * step]} unit="%" series={[
        { label: "자동 해결률", color: "#a7ddca", values: trend.map((row) => row.autoResolutionRate * 100) },
        { label: "인계율", color: "#87c9de", values: trend.map((row) => row.handoffRate * 100) },
        { label: "싫어요 비율", color: "#e49484", values: trend.map((row) => row.dislikeRate * 100) },
        { label: "평가 세트 오답률", color: "#e3bc8f", dashed: true, values: trend.map((row) => row.evaluationErrorRate * 100) },
      ]} />
    </section>
    <section className="ops-card"><CardTitle title="싫어요 받은 답변" description="최근 반응과 답변 추적을 확인하세요." />
      {data.dislikedAnswers.length ? <ul className="ops-dislikes">{data.dislikedAnswers.map((item) => {
        const message = "message" in item ? item.message : undefined;
        return <li key={"message" in item ? item.message.id : item.messageId}>
          <button onClick={() => choose({ kind: "disliked", item })}><ThumbsDown size={15} aria-hidden /><span>#{item.conversationId}</span><strong>{item.question || message?.text}</strong>
            {message ? <time dateTime={message.createdAt}>{clock(message.createdAt)}</time> : <span />}
            <ChevronRight size={17} aria-hidden /></button>
        </li>;
      })}</ul> : <p className="ops-notice">아직 싫어요 반응이 없어요.</p>}
    </section>
  </div>;
}
