import createClient from "openapi-fetch";
import type { components, paths } from "./trace-schema";

export type Trace = components["schemas"]["SupportTraceDetail"];
export type Stage = components["schemas"]["SupportTraceStage"];
export type LabRequest = components["schemas"]["SupportLabRequest"];
export type TraceEvent =
  | { type: "start"; traceId: string }
  | { type: "stage"; traceId: string; stage: Stage }
  | { type: "done"; traceId: string; stages: Stage[] };

export const localLab = import.meta.env.DEV && import.meta.env.VITE_SUPPORT_LOCAL_LAB === "true";
const base = import.meta.env.VITE_SUPPORT_TRACE_URL || "/api";
export const stageNames = {
  embedding: "질문 임베딩", search: "조항 검색", prompt: "프롬프트 조립", model: "모델 호출",
  tool: "예약 조회", grounding: "근거 검증", outcome: "최종 답변",
} satisfies Record<Stage["name"], string>;

function headers(token?: string) {
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

export function traceApi(token?: string) {
  return createClient<paths>({ baseUrl: base, headers: headers(token) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStage(value: unknown): value is Stage {
  return isRecord(value) && typeof value.name === "string" && Object.hasOwn(stageNames, value.name)
    && (value.status === "ok" || value.status === "failed" || value.status === "error" || value.status === "skipped")
    && typeof value.durationMs === "number" && value.durationMs >= 0 && isRecord(value.summary)
    && (value.details === undefined || isRecord(value.details))
    && (value.summary.rankings === undefined || (Array.isArray(value.summary.rankings)
      && value.summary.rankings.every((rank: unknown) => isRecord(rank) && typeof rank.rank === "number"
        && typeof rank.number === "string" && typeof rank.title === "string"
        && (rank.score === null || typeof rank.score === "number"))));
}

function parseEvent(frame: string): TraceEvent {
  const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
  const value: unknown = JSON.parse(data);
  if (isRecord(value) && typeof value.traceId === "string") {
    if (value.type === "start") return { type: "start", traceId: value.traceId };
    if (value.type === "stage" && isStage(value.stage)) {
      return { type: "stage", traceId: value.traceId, stage: value.stage };
    }
    if (value.type === "done" && Array.isArray(value.stages) && value.stages.every(isStage)) {
      return { type: "done", traceId: value.traceId, stages: value.stages };
    }
  }
  throw new Error("Invalid trace event");
}

export async function readTraceEvents(stream: ReadableStream<Uint8Array>, onEvent: (event: TraceEvent) => void) {
  let buffer = "";
  let id: string | undefined;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Trace stream ended before completion");
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        if (!frame.trim() || frame.startsWith(":")) continue;
        const event = parseEvent(frame);
        if (event.type === "start" && id === undefined) id = event.traceId;
        else if (!id || id !== event.traceId || event.type === "start") throw new Error("Mismatched trace ID");
        onEvent(event);
        if (event.type === "done") return;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function runLab(
  request: LabRequest, token: string | undefined, signal: AbortSignal, onEvent: (event: TraceEvent) => void,
) {
  const response = await fetch(base + "/admin/support-lab/runs", {
    method: "POST", signal, headers: { "Content-Type": "application/json", ...headers(token) },
    body: JSON.stringify(request),
  });
  if (!response.ok || !response.body) {
    const problem: unknown = await response.json().catch(() => undefined);
    if (isRecord(problem) && problem.code === "BLOCKING_LLM_DISABLED") {
      throw new Error("서버에서 동기 호출 시험을 허용해야 해요.");
    }
    throw new Error(response.status === 403 || response.status === 401
      ? "운영자 계정 또는 로컬 실험실에서 실행할 수 있어요." : "실행을 시작할 수 없어요.");
  }
  await readTraceEvents(response.body, onEvent);
}
