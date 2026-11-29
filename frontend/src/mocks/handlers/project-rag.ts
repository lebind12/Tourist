import { delay, http, HttpResponse, type DefaultBodyType, type PathParams } from "msw";
import type { components } from "../../api/schema";

type Schemas = components["schemas"];
type Section = Schemas["ProjectRagSection"];
type Hit = Schemas["ProjectRagHit"];
type Turn = Schemas["ProjectRagTurn"];
type Problem = Schemas["ProjectRagProblem"];
type MockDocument = {
  id: string;
  path: string;
  version: string;
  matches: RegExp;
  title: string;
  excerpt: string;
  sections: [Section, ...Section[]];
};

const queue = {
  id: "queue-decision",
  path: "docs/adr/0008-holiday-queue.md",
  version: "a1",
  matches: /대기열|명절|몰리|붐비|0008|holiday-queue/i,
  title: "ADR 0008 · 명절 예매 대기열",
  excerpt: "대기 신청(로그인 없음) → 번호표(도착 번호와 서명, 화면 메모리에만) → 폴링 → 입장권 → 로그인 → 좌석 → 결제.",
  sections: [
    {
      id: "decision",
      heading: "결정",
      text: "흐름: 대기 신청(로그인 없음) → 번호표(도착 번호와 서명, 화면 메모리에만) → 폴링 → 입장권 → 로그인 → 좌석 → 결제. 새로고침하면 번호표를 잃고 맨 뒤로 가며, 화면에 그 사실을 표시한다.\n\n순번 계산: 순번 = 내 도착 번호 − 입장 진행 번호. 각 Pod는 입장 진행 번호를 1초에 한 번 Redis에서 읽어 두고, 폴링 요청에는 Redis에 접근하지 않는다.",
    },
    {
      id: "background",
      heading: "배경",
      text: "명절 예매는 오픈 순간 사람이 한꺼번에 몰리는 상황을 전제로 한다.",
    },
  ],
} satisfies MockDocument;

const llm = {
  id: "llm-decision",
  path: "docs/adr/0011-support-llm.md",
  version: "b1",
  matches: /상담|임베딩|0011|support-llm|gemini|vertex/i,
  title: "ADR 0011 · 상담 서버와 LLM",
  excerpt: "답변 모델은 gemini-3.5-flash(global), 임베딩은 gemini-embedding-001 768차원(asia-northeast3)이다.",
  sections: [
    {
      id: "decision",
      heading: "결정",
      text: "상담 서버는 1단계부터 별도 Deployment(자기 이미지)이고 FastAPI로 만든다.\n\n답변 모델은 gemini-3.5-flash(global), 임베딩은 gemini-embedding-001 768차원(asia-northeast3)이다.",
    },
  ],
} satisfies MockDocument;

const documents = [queue, llm];

function sourceUrl(document: MockDocument, section = document.sections[0].id) {
  const { path, version } = document;
  return `/project/source?${new URLSearchParams({ path, version, section })}`;
}

function toHit(document: MockDocument): Hit {
  const { id, title, excerpt, sections } = document;
  return {
    id, title, excerpt, heading: sections[0].heading,
    url: sourceUrl(document), kind: "adr", status: "accepted",
  };
}

function isInput(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= 1000;
}

function isTurn(value: unknown): value is Turn {
  return typeof value === "object" && value !== null &&
    "role" in value && (value.role === "user" || value.role === "assistant") &&
    "text" in value && isInput(value.text);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
}

function invalid() {
  return HttpResponse.json<Schemas["ProjectRagProblem"]>({ message: "요청 내용을 확인해 주세요." }, { status: 422 });
}

function mockFailure(input: string) {
  if (input.trim() === "호출 한도") {
    return HttpResponse.json<Schemas["ProjectRagProblem"]>(
      { message: "잠시 후 다시 시도해 주세요." },
      { status: 429, headers: { "Retry-After": "30" } },
    );
  }
  if (input.trim() === "검색 장애") {
    return HttpResponse.json<Schemas["ProjectRagProblem"]>({ message: "문서 검색에 연결하지 못했어요." }, { status: 503 });
  }
}

export const projectRagHandlers = [
  http.post<PathParams, DefaultBodyType, Schemas["ProjectRagSearchResponse"] | Problem>("*/api/project/search", async ({ request }) => {
    const { query } = await readBody(request);
    if (!isInput(query)) return invalid();
    await delay(query.includes("느린 응답") ? 2200 : 300);
    return mockFailure(query) ?? HttpResponse.json<Schemas["ProjectRagSearchResponse"]>({
      hits: documents.filter((document) => document.matches.test(query)).map(toHit),
    });
  }),
  http.post<PathParams, DefaultBodyType, Schemas["ProjectRagChatResponse"] | Problem>("*/api/project/chat", async ({ request }) => {
    const { question, history } = await readBody(request);
    if (!isInput(question) || !Array.isArray(history) || history.length > 6 || !history.every(isTurn)) {
      return invalid();
    }
    await delay(question.includes("느린 응답") ? 2200 : 450);
    const failure = mockFailure(question);
    if (failure) return failure;

    const direct = documents.filter((document) => document.matches.test(question));
    const implementationQuestion = /구현|완료|배포/.test(question);
    const previousTopic = [...history].reverse().find((turn) =>
      turn.role === "user" && documents.some((document) => document.matches.test(turn.text)));
    const matches = direct.length === 0 && implementationQuestion && previousTopic
      ? documents.filter((document) => document.matches.test(previousTopic.text))
      : direct;
    const hits = matches.map(toHit);
    if (question.includes("생성 장애")) {
      return HttpResponse.json<Schemas["ProjectRagChatResponse"]>({ state: "unavailable", statements: [], hits });
    }
    if (hits.length === 0) {
      return HttpResponse.json<Schemas["ProjectRagChatResponse"]>({ state: "insufficient", statements: [], hits });
    }

    const statements = matches.map(({ id, title }) => ({
      text: implementationQuestion
        ? `${title}에서 설계 결정을 확인할 수 있어요. 이 기록만으로는 현재 구현 여부를 확인하기 어려워요.`
        : id === queue.id
          ? "명절 예매 설계에서는 대기열 번호표를 먼저 받고, 차례가 된 뒤 로그인해요. 화면은 주기적으로 순번을 확인해요."
          : "상담 서버 설계에서는 FastAPI를 사용하고, 답변에는 gemini-3.5-flash, 임베딩에는 gemini-embedding-001을 사용해요.",
      sourceIds: [id],
    }));
    return HttpResponse.json<Schemas["ProjectRagChatResponse"]>({ state: "answered", statements, hits });
  }),
  http.get<PathParams, DefaultBodyType, Schemas["ProjectRagSourceResponse"] | Schemas["ProjectRagSourceChanged"] | Problem>("*/api/project/source", ({ request }) => {
    const params = new URL(request.url).searchParams;
    const path = params.get("path");
    const version = params.get("version");
    const section = params.get("section");
    if (!path?.trim() || !version?.trim() || !section?.trim()) return invalid();

    const document = documents.find((item) => item.path === path);
    const hasSection = document?.sections.some((item) => item.id === section);
    if (document && version !== document.version) {
      return HttpResponse.json<Schemas["ProjectRagSourceChanged"]>(
        { latestUrl: sourceUrl(document, hasSection ? section : undefined) }, { status: 409 },
      );
    }
    if (!document || !hasSection) {
      return HttpResponse.json<Schemas["ProjectRagProblem"]>(
        { message: "이 출처는 더 이상 공개되지 않아요." }, { status: 404 },
      );
    }
    return HttpResponse.json<Schemas["ProjectRagSourceResponse"]>({
      title: document.title, sections: document.sections,
    });
  }),
];
