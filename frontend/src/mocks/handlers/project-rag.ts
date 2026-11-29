import { delay, http, HttpResponse, type DefaultBodyType, type PathParams } from "msw";
import type { components } from "../../api/schema";

type Schemas = components["schemas"];
type Section = Schemas["ProjectRagSection"];
type Hit = Schemas["ProjectRagHit"];
type ChatResponse = Schemas["ProjectRagChatResponse"];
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

const queueBackground = {
  id: "background",
  heading: "배경",
  text: "명절 예매는 오픈 순간 사람이 한꺼번에 몰리는 상황을 전제로 한다.",
} satisfies Section;

const queueReason = {
  id: "line-before-login",
  heading: "줄과 로그인의 순서",
  text: "로그인 후 줄 서기 (계정당 한 자리)\n오픈 순간 회원 서버가 먼저 몰리고, 떠난 사람 정리 규칙이 필요하다.\n\n줄 서기 후 로그인 (새로고침하면 맨 뒤)\n회원 서버가 대기열 뒤에서 보호된다. 정리 규칙과 로그인 빈도 제한이 필요 없다.",
} satisfies Section;

const queue = {
  id: "queue-decision",
  path: "docs/adr/0008-holiday-queue.md",
  version: "a1",
  matches: /대기열|명절|몰리|붐비|로그인\s*(?:전|보다\s*먼저)|0008|holiday-queue/i,
  title: "ADR 0008 · 명절 예매 대기열",
  excerpt: "대기 신청(로그인 없음) → 번호표(도착 번호와 서명, 화면 메모리에만) → 폴링 → 입장권 → 로그인 → 좌석 → 결제.",
  sections: [
    {
      id: "decision",
      heading: "결정",
      text: "흐름: 대기 신청(로그인 없음) → 번호표(도착 번호와 서명, 화면 메모리에만) → 폴링 → 입장권 → 로그인 → 좌석 → 결제. 새로고침하면 번호표를 잃고 맨 뒤로 가며, 화면에 그 사실을 표시한다.\n\n순번 계산: 순번 = 내 도착 번호 − 입장 진행 번호. 각 Pod는 입장 진행 번호를 1초에 한 번 Redis에서 읽어 두고, 폴링 요청에는 Redis에 접근하지 않는다.",
    },
    queueBackground,
    queueReason,
  ],
} satisfies MockDocument;

const supportTechnology = /fastapi|임베딩|gemini|vertex/i;
// The same technology can be the object of a design question or part of the subject's name.
const designChoice = /(?:어떤|어느|무슨)\s*(?:프레임워크|모델|기술|설계|구조|방식)/;
const namedDesignChoice = new RegExp(`(?:${supportTechnology.source})(?:-[\\w.-]+)?(?:\\s+(?:모델|프레임워크))?`);
const designAction = /(?:으로|로|을|를|은|는)?\s+(?:(?:왜|어떻게|쓰도록|사용하도록)\s+)?(?:쓰|써|썼|사용(?:하|했)|선택(?:하|했)|채택(?:하|했)|만들(?:었)?|설계(?:하|했)|구성(?:하|했))/;
const designClauseEnding = /(?:고(?!\s*(?:있|싶))|는지(?:와|도|를)?|는\s*이유(?:와|도|를)?|나요?|어(?:요)?|니|습니까|(?=\?))(?=\s|[,.?!]|$)/;
const supportDesignAction = new RegExp(`(?:${designChoice.source}|${namedDesignChoice.source})${designAction.source}${designClauseEnding.source}`, "i");
const supportDesignTopicRequest = /(?:프레임워크|모델|기술|설계|구조|방식)(?:(?:은|는|이|가)?\s*(?:뭐|무엇)|(?:을|를)\s*(?:설명|알려)|(?:와|과|\s+및)\s*(?:실제\s*)?(?:운영\s*(?:효과|성과)|실측))/;

const llm = {
  id: "llm-decision",
  path: "docs/adr/0011-support-llm.md",
  version: "b1",
  matches: new RegExp(`상담|0011|support-llm|${supportTechnology.source}`, supportTechnology.flags),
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

function toHit(document: MockDocument, section = document.sections[0]): Hit {
  const primary = section === document.sections[0];
  return {
    id: primary ? document.id : `${document.id}-${section.id}`,
    title: document.title,
    excerpt: primary ? document.excerpt : section.text,
    heading: section.heading,
    url: sourceUrl(document, section.id), kind: "adr", status: "accepted",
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
      hits: documents.filter((document) => document.matches.test(query)).map((document) => toHit(document)),
    });
  }),
  http.post<PathParams, DefaultBodyType, ChatResponse | Problem>("*/api/project/chat", async ({ request }) => {
    const { question, history } = await readBody(request);
    if (!isInput(question) || !Array.isArray(history) || history.length > 6 || !history.every(isTurn)) {
      return invalid();
    }
    await delay(question.includes("느린 응답") ? 2200 : 450);
    const failure = mockFailure(question);
    if (failure) return failure;

    const direct = documents.filter((document) => document.matches.test(question));
    const implementationQuestion = /구현|완료|배포/.test(question);
    const operatingEffectQuestion = /운영(?:에서(?:도)?)?\s*(?:효과|성과)|실측/.test(question);
    const queueReasonQuestion = queue.matches.test(question) && /로그인/.test(question) && /왜|이유/.test(question);
    const previousTopic = [...history].reverse().find((turn) =>
      turn.role === "user" && documents.some((document) => document.matches.test(turn.text)));
    const matches = direct.length === 0 && (implementationQuestion || operatingEffectQuestion) && previousTopic
      ? documents.filter((document) => document.matches.test(previousTopic.text))
      : direct;
    const hits = matches.map((document) => toHit(document));
    if (/생성 장애|검증 장애/.test(question)) {
      return HttpResponse.json<ChatResponse>({ state: "unavailable", statements: [], hits });
    }
    const hasQueue = matches.includes(queue);
    const hasSupport = matches.includes(llm);
    const supportDesignQuestion = supportDesignAction.test(question) || supportDesignTopicRequest.test(question);
    const supportEffectOnly = operatingEffectQuestion && !hasQueue && !implementationQuestion &&
      !supportDesignQuestion;
    if (hits.length === 0 || question.includes("근거 부족") || supportEffectOnly) {
      return HttpResponse.json<ChatResponse>({ state: "insufficient", statements: [], hits });
    }

    let limitation = "";
    if (operatingEffectQuestion) {
      limitation = implementationQuestion
        ? "현재 구현 여부와 실제 운영 효과는 문서에서 확인하지 못했어요."
        : "실제 운영 효과는 문서에서 확인하지 못했어요.";
    } else if (implementationQuestion) {
      limitation = "현재 구현 여부를 확인하기 어려워요.";
    }

    const statements: ChatResponse["statements"] = [];
    const includeQueueDetail = !limitation || !hasSupport;
    if (queueReasonQuestion) {
      const reason = toHit(queue, queueReason);
      const background = toHit(queue, queueBackground);
      hits.unshift(reason, background);
      statements.push({
        text: "예매 시작 때 로그인 요청이 한꺼번에 몰리는 것을 줄이기 위해서예요.",
        sourceIds: [reason.id, background.id],
      });
    }
    if (hasQueue && (!queueReasonQuestion || includeQueueDetail)) {
      let text = "명절 예매 설계에서는 대기열 번호표를 먼저 받고, 차례가 된 뒤 로그인해요.";
      if (operatingEffectQuestion) {
        text = "명절 예매에서는 번호표를 받고 입장할 차례가 되면 로그인하도록 설계했어요.";
      } else if (queueReasonQuestion) {
        text = "먼저 번호표를 받고, 입장할 차례가 되면 로그인하도록 설계했어요.";
      } else if (includeQueueDetail) {
        text += " 화면은 주기적으로 순번을 확인해요.";
      }
      statements.push({ text, sourceIds: [queue.id] });
    }
    if (hasSupport) {
      statements.push({
        text: "상담 서버 설계에서는 FastAPI를 사용하고, 답변에는 gemini-3.5-flash, 임베딩에는 gemini-embedding-001을 사용해요.",
        sourceIds: [llm.id],
      });
    }
    const lastStatement = statements.at(-1);
    if (limitation && lastStatement) lastStatement.text += ` ${limitation}`;
    return HttpResponse.json<ChatResponse>({
      state: "answered", coverage: limitation ? "partial" : "full", statements, hits,
    });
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
