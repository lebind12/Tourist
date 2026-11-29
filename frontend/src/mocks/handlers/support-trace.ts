import { http, HttpResponse } from "msw";
import { mockAdmin } from "./admin-state";
import { problem } from "./mock-http";
import type { Stage, Trace, TraceEvent } from "../../admin/trace-api";

const root = "*/api/admin";
const exampleId = "a72c8f8f-34a1-42f4-9be1-740c7d8cf6c4";
const policy = "출발 2일 전 23:59까지 수수료가 없다.";
function stages(): Stage[] {
  return [
    { name: "embedding", status: "ok", durationMs: 145, summary: { calls: 1, dimensions: 768 } },
    { name: "search", status: "ok", durationMs: 8, summary: {
      rankings: [{ rank: 1, number: "4.2", title: "명절 승차권 취소", score: 0.848 }],
    } },
    { name: "prompt", status: "ok", durationMs: 2, summary: { inputTokens: 258 }, details: { finalPrompt: policy } },
    { name: "model", status: "ok", durationMs: 743, summary: { inputTokens: 258, outputTokens: 53, thoughtTokens: 42, calls: 1 },
      details: { thoughtSummary: "명절 승차권의 무료 마감 시각을 확인했어요." } },
    { name: "tool", status: "skipped", durationMs: 0, summary: {} },
    { name: "grounding", status: "ok", durationMs: 1, summary: { passed: true }, details: { reason: "4.2 조항과 일치" } },
    { name: "outcome", status: "ok", durationMs: 0, summary: {},
      details: { answer: "명절 승차권은 출발 2일 전 23:59까지 수수료 없이 취소할 수 있어요." } },
  ];
}
const trace: Omit<Trace, "stages"> = {
  id: exampleId, conversationId: "1042", messageId: null, question: null, source: "conversation",
  createdAt: "2026-11-29T04:30:00Z",
};

export const supportTraceHandlers = [
  http.get(root + "/support-traces", ({ request }) => mockAdmin(request)
    ? HttpResponse.json({ items: [{ ...trace, messageId: new URL(request.url).searchParams.get("messageId") }] })
    : problem(401, "ADMIN_AUTH_REQUIRED")),
  http.get(root + "/support-traces/:traceId", ({ request, params }) => {
    if (!mockAdmin(request)) return problem(401, "ADMIN_AUTH_REQUIRED");
    if (params.traceId !== exampleId) return problem(404, "TRACE_NOT_FOUND");
    return HttpResponse.json({
      ...trace, stages: stages().map(({ name, status, durationMs, summary }) => ({ name, status, durationMs, summary })),
    });
  }),
  http.post(root + "/support-lab/runs", () => {
    if (import.meta.env.VITE_SUPPORT_LOCAL_LAB !== "true") return problem(403, "LAB_ACCESS_REQUIRED");
    const traceId = crypto.randomUUID();
    const finalStages = stages();
    const events: TraceEvent[] = [
      { type: "start", traceId }, ...finalStages.map((stage): TraceEvent => ({ type: "stage", traceId, stage })),
      { type: "done", traceId, stages: finalStages },
    ];
    const encoder = new TextEncoder();
    return new HttpResponse(new ReadableStream({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        const event = events.shift();
        if (event) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        else controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream" } });
  }),
  http.put(root + "/support-lab/runs/:traceId/evaluation-question", ({ params }) =>
    import.meta.env.VITE_SUPPORT_LOCAL_LAB === "true"
      ? HttpResponse.json({ traceId: params.traceId })
      : problem(403, "LAB_ACCESS_REQUIRED")),
];
