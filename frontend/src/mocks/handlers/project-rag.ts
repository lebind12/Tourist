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

const holidayQueueDesign = /(?:^|\s)큐\s*(?:설계|구조)|대기열.{0,15}(?:설계|구조)|(?:설계|구조).{0,15}대기열/;
const messageQueue = /메시지\s*(?:큐|대기열)|message\s*queue|kafka/i;
const isHolidayQueueDesign = (text: string) => holidayQueueDesign.test(text) && !messageQueue.test(text);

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
      text: "흐름: 대기 신청(로그인 없음) → 번호표(도착 번호와 서명, 화면 메모리에만) → 폴링 → 입장권 → 로그인 → 좌석 → 결제. 새로고침하면 번호표를 잃고 맨 뒤로 가며, 화면에 그 사실을 표시한다.\n\n순번 계산: 순번 = 내 도착 번호 − 입장 진행 번호. 각 Pod는 입장 진행 번호를 1초에 한 번 Redis에서 읽어 두고, 폴링 요청에는 Redis에 접근하지 않는다.\n\n입장 제어: Redis에 `last_seq`, `pointer`, `pending`(차례가 됐지만 아직 안 옴, 10초 마감), `active`(입장권, 10분 만료)를 둔다. 잠금을 잡은 Pod 하나가 1초마다 만료를 정리하고, 빈자리 = 정원 − (`active` + `pending`), 들일 인원 = min(빈자리, 초당 최대)만큼 `pointer`를 올린다. 결제가 끝나면 교통 서버가 Kafka로 입장 종료를 알려 자리를 되돌리고, 알림이 없어도 10분 뒤 만료된다.\n\n입장 후 공정성: 입장권은 처음 쓰일 때 계정에 묶이고, 계정당 동시 1장, 1인당 구매 매수 제한을 교통 서버가 지킨다.",
    },
    queueBackground,
    queueReason,
  ],
} satisfies MockDocument;

const holidayArchitecture = {
  id: "holiday-architecture-decision",
  path: "docs/adr/0003-holiday-booking-isolation.md",
  version: "e1",
  matches: /명절.{0,12}예매.{0,20}(?:설계|구조)|0003|holiday-booking-isolation/i,
  title: "ADR 0003 · 명절 특별 예매와 일반 예약의 분리",
  excerpt: "명절 특별 예매와 일반 예약은 별도 처리 경로로 구현한다.",
  sections: [{
    id: "decision",
    heading: "결정",
    text: "명절 특별 예매와 일반 예약은 별도 처리 경로로 구현한다. 명절 대기열이 새 대기자를 받을 수 없는 동안에도 일반 고객은 숙소 예약과 결제를 완료할 수 있어야 한다.",
  }],
} satisfies MockDocument;

const holidayRules = {
  id: "holiday-sales-decision",
  path: "docs/adr/0004-holiday-sales.md",
  version: "f1",
  matches: /명절.{0,16}(?:규정|규칙|판매\s*정책)|0004|holiday-sales/i,
  title: "ADR 0004 · 특별 예매 대상 운행편의 판매 경로",
  excerpt: "특별 예매가 열린 동안 대상 운행편의 모든 좌석은 특별 예매 전용이다.",
  sections: [{
    id: "decision",
    heading: "결정",
    text: "특별 예매가 열린 동안 대상 운행편의 모든 좌석은 특별 예매 전용이다. 일반 경로로 직접 요청해도 해당 좌석을 선점하거나 구매할 수 없다. 대상 밖 운행편과 숙소는 일반 경로로 예약한다.",
  }],
} satisfies MockDocument;

const booking = {
  id: "booking-decision",
  path: "docs/adr/0002-booking-backend-framework.md",
  version: "c1",
  matches: /예약\s*(?:[·ㆍ/과와]|및)\s*결제|예약\s*(?:서버|백엔드)|spring\s*boot|스프링\s*부트|\bjava\b|0002|booking-backend-framework/i,
  title: "ADR 0002 · 예약·결제 백엔드 프레임워크",
  excerpt: "예약·결제 백엔드는 Java와 Spring Boot로 작성한다.",
  sections: [{
    id: "decision",
    heading: "결정",
    text: "예약·결제 백엔드는 Java와 Spring Boot로 작성한다. 익숙한 스택에서 로컬 DB 트랜잭션 경계를 명시하고, 경계 안에서 실패했을 때의 롤백과 복구 재실행 결과를 테스트로 연결할 수 있다는 점을 우선했다.",
  }],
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
      text: "상담 서버는 1단계부터 별도 Deployment(자기 이미지)이고 FastAPI로 만든다.\n\n답변 모델은 gemini-3.5-flash(global), 임베딩은 gemini-embedding-001 768차원(asia-northeast3)이다.\n\nVertex 호출은 상담 서버 전용 Google 서비스 계정(`roles/aiplatform.user`만)의 키를 쿠버네티스 Secret에 넣어 쓴다.",
    },
  ],
} satisfies MockDocument;

const frontend = {
  id: "frontend-decision",
  path: "docs/adr/0012-frontend-apps.md",
  version: "d1",
  matches: /프론트\s*엔드|프런트\s*엔드|\b(?:frontend|react|typescript|vite)\b|0012/i,
  title: "ADR 0012 · 프론트엔드 구조와 배포",
  excerpt: "React + TypeScript + Vite로 한 프로젝트(`frontend/`)에서 진입점 3개를 빌드한다.",
  sections: [{
    id: "decision",
    heading: "결정",
    text: "React + TypeScript + Vite로 한 프로젝트(`frontend/`)에서 진입점 3개를 빌드한다.\n\n서비스 앱(`index.html`): 홈, 관광지, 숙소, 일반 교통, 내 여행(목록·상세, 시간 순 보기), 일반 결제, 알림, 상담 채팅, 로그인.\n\n명절 앱(`holiday.html`, `/holiday/*`): 행사·카운트다운 → 대기 → 입장 후 로그인 → 좌석 → 결제 → 완료. 카운트다운·대기 조각만 처음 받고, 로그인·좌석·결제 코드는 입장한 사람만 받는다.\n\n관리 앱(`admin.html`, `/admin/*`): 상담함, 챗봇 지표, 대기열 관제, 결제·대사, 행사 관리, 트래픽 생성.",
  }],
} satisfies MockDocument;

const stack = [booking, llm, frontend];
const documents = [queue, holidayArchitecture, holidayRules, ...stack];
const genericStack = /프레임워크|기술\s*스택|(?:어떤|무슨|어느)\s*기술|^\s*기술\s*$|tech(?:nology)?\s+stack/i;
const reasonFollowUp = /^(?:왜(?:요|죠)?|왜\s+(?:그걸|이걸|그렇게)|(?:(?:그걸|이걸|그렇게)\s+)?왜\s+(?:(?:그걸|이걸|그렇게)\s+)?(?:선택|사용|채택|썼|골랐).*|(?:그\s*)?이유(?:는|가)?(?:\s*(?:뭐|무엇).*)?)[?？]?$/;
const designFollowUp = /^(?:그\s*)?(?:설계|구조)(?:는|가)?(?:\s*(?:어떻게|좀\s*더).*)?[?？]?$/;

function matchingDocuments(text: string): MockDocument[] {
  const direct = documents.filter((document) => document === queue
    ? isHolidayQueueDesign(text) || (queue.matches.test(text) && (!messageQueue.test(text) || /명절|0008/.test(text)))
    : document.matches.test(text));
  return direct.length === 0 && genericStack.test(text) ? stack : direct;
}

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

type Statement = ChatResponse["statements"][number];

function explain(document: MockDocument, text: string): Statement {
  return { text, sourceIds: [document.id] };
}

const queueDesignStatements = [
  explain(queue, "명절 예매에서는 로그인 없이 번호표를 받고, 화면이 주기적으로 순번을 조회하는 폴링을 하다가 입장권을 받으면 로그인하도록 설계했어요."),
  explain(queue, "각 서버는 Redis의 입장 진행 번호를 1초마다 읽어 두고, 도착 번호에서 그 값을 빼서 순번을 계산해요."),
  explain(queue, "한 서버가 1초마다 만료를 정리하고, Redis의 입장 진행 번호(pointer)를 빈자리와 초당 최대 입장 인원 중 작은 값만큼 올려요."),
];

const supportStatement = explain(llm, "상담 서버 설계에서는 FastAPI를 사용하고, Vertex AI의 Gemini로 답변(gemini-3.5-flash)과 임베딩(gemini-embedding-001)을 처리해요.");

function technologyStatements(matches: MockDocument[], springReason: boolean): Statement[] {
  const statements: Statement[] = [];
  if (matches.includes(booking)) {
    statements.push(explain(booking, springReason
      ? "예약·결제 백엔드에 Spring Boot를 선택한 이유는 익숙한 환경에서 DB 트랜잭션 범위를 명시하고, 실패 시 롤백과 복구 재실행 결과를 테스트로 확인하기 쉬웠기 때문이에요."
      : "예약·결제 백엔드는 Java와 Spring Boot로 만들도록 설계했어요."));
  }
  if (matches.includes(llm)) statements.push(supportStatement);
  if (matches.includes(frontend)) {
    statements.push(explain(frontend, "프론트엔드는 React, TypeScript, Vite로 서비스·명절·관리 앱의 세 진입점을 빌드하도록 설계했어요."));
  }
  return statements;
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
      hits: matchingDocuments(query).map((document) => toHit(document)),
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

    const direct = matchingDocuments(question);
    const implementationQuestion = /구현|완료|배포/.test(question);
    const operatingEffectQuestion = /운영(?:에서(?:도)?)?\s*(?:효과|성과)|실측/.test(question);
    const queueReasonQuestion = queue.matches.test(question) && /로그인/.test(question) && /왜|이유/.test(question);
    const userQuestions = history.filter(({ role }) => role === "user").map(({ text }) => text).reverse();
    const previousQuestion = userQuestions[0] ?? "";
    const previousDocuments = matchingDocuments(previousQuestion);
    const asksWhy = /왜|이유/.test(question);
    const springFollowUp = direct.length === 0 && reasonFollowUp.test(question.trim()) &&
      previousDocuments.length === 1 && previousDocuments.includes(booking);
    const queueFollowUp = direct.length === 0 && designFollowUp.test(question.trim()) &&
      previousDocuments.includes(holidayArchitecture);
    let matches = direct;
    if (springFollowUp) matches = [booking];
    else if (queueFollowUp) matches = [queue];
    else if (direct.length === 0 && (implementationQuestion || operatingEffectQuestion)) {
      matches = userQuestions.map(matchingDocuments).find((topic) => topic.length > 0) ?? [];
    }
    const hits = matches.map((document) => toHit(document));
    if (/생성 장애|검증 장애/.test(question)) {
      return HttpResponse.json<ChatResponse>({ state: "unavailable", statements: [], hits });
    }
    const hasQueue = matches.includes(queue);
    const hasSupport = matches.includes(llm);
    const supportDesignQuestion = supportDesignAction.test(question) || supportDesignTopicRequest.test(question);
    const supportEffectOnly = operatingEffectQuestion && matches.length === 1 && hasSupport && !implementationQuestion &&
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
    if (matches.includes(holidayRules)) {
      statements.push(explain(holidayRules, "Tourist의 명절 예매 규정은 행사 중 대상 운행편의 모든 좌석을 특별 예매 전용으로 두고, 대상 밖 운행편과 숙소는 일반 경로로 예약하게 해요."));
      if (!hits.some(({ id }) => id === queue.id)) hits.push(toHit(queue));
      statements.push(explain(queue, "입장권은 처음 쓸 때 계정에 묶이며, 교통 서버는 계정당 동시 입장권 1장과 1인당 구매 매수 제한을 적용해요."));
    } else if (isHolidayQueueDesign(question) || queueFollowUp) {
      statements.push(...queueDesignStatements);
    } else if (matches.includes(holidayArchitecture)) {
      statements.push(explain(holidayArchitecture, "명절 특별 예매와 일반 예약을 별도 경로로 나눠, 명절 대기열이 새 신청을 받지 못해도 일반 고객이 숙소 예약과 결제를 완료할 수 있도록 설계했어요."));
      if (!hits.some(({ id }) => id === queue.id)) hits.push(toHit(queue));
      statements.push(explain(queue, "명절 예매는 번호표를 받은 뒤 순번을 조회하고 입장권을 받은 차례에 로그인하는 흐름이에요."));
    }

    const hasNewStackTopic = matches.includes(booking) || matches.includes(frontend);
    if (statements.length > 0 || hasNewStackTopic) {
      if (hasNewStackTopic && hasQueue && statements.length === 0) {
        statements.push(explain(queue, "명절 예매는 대기열 번호표를 받고 차례가 되면 로그인하도록 설계했어요."));
      }
      statements.push(...technologyStatements(matches, asksWhy || springFollowUp));
      const answerLimit = limitation ? 2 : 3;
      const answer = statements.slice(0, answerLimit).map((statement, index, selected) =>
        limitation && index === selected.length - 1 ? { ...statement, text: `${statement.text} ${limitation}` } : statement);
      return HttpResponse.json<ChatResponse>({
        state: "answered", coverage: limitation || statements.length > answerLimit ? "partial" : "full", statements: answer, hits,
      });
    }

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
      statements.push({ ...supportStatement });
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
