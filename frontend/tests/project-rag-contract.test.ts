import { fileURLToPath } from "node:url";
import createClient from "openapi-fetch";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, it } from "vitest";

import type { components, paths } from "../src/api/schema";
import { projectRagHandlers } from "../src/mocks/handlers/project-rag";
import { responseValidator } from "./contract";

const contract = fileURLToPath(new URL("../../contracts/project-rag.yaml", import.meta.url));
const api = createClient<paths>({ baseUrl: "http://localhost/api", fetch: (request) => fetch(request) });
const server = setupServer(...projectRagHandlers);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

async function expectContract(response: Response, path: string, method: string, status: number) {
  expect(response.status).toBe(status);
  const validate = await responseValidator(contract, path, method, String(status));
  expect(validate(await response.clone().json()), JSON.stringify(validate.errors)).toBe(true);
}

const queueQuestion = "명절에 접속자가 몰리면 어떻게 처리해?";
const sourcePath = "/project/source";
const queueSource = { path: "docs/adr/0008-holiday-queue.md", version: "a1", section: "decision" };

it("opens the same section and excerpt from a search result", async () => {
  const search = await post("/project/search", { query: "ADR 0008" });
  await expectContract(search, "/project/search", "post", 200);
  const { hits: [hit] } = await search.json();
  expect(hit).toMatchObject({ title: "ADR 0008 · 명절 예매 대기열", heading: "결정" });
  const url = new URL(hit.url, "http://localhost");
  expect(url.pathname).toBe(sourcePath);
  const response = await fetch(`http://localhost/api${url.pathname}${url.search}`);
  await expectContract(response, sourcePath, "get", 200);
  expect(await response.json()).toMatchObject({
    title: hit.title,
    sections: expect.arrayContaining([
      expect.objectContaining({
        id: url.searchParams.get("section"),
        heading: hit.heading,
        text: expect.stringContaining(hit.excerpt),
      }),
    ]),
  });
});

it("uses previous turns for a follow-up and cites only hits from that response", async () => {
  const first = await api.POST("/project/chat", { body: { question: queueQuestion, history: [] } });
  expect(first.data?.state).toBe("answered");
  const statement = first.data?.statements[0]?.text ?? "";
  expect(statement).toContain("대기열");
  const question = "그게 지금 구현됐어?";
  const withoutHistory = await api.POST("/project/chat", { body: { question, history: [] } });
  expect(withoutHistory.data?.state).toBe("insufficient");

  const body = { question, history: [
    { role: "user", text: queueQuestion },
    { role: "assistant", text: statement },
  ] } satisfies NonNullable<paths["/project/chat"]["post"]["requestBody"]>["content"]["application/json"];
  const response = await post("/project/chat", body);
  await expectContract(response, "/project/chat", "post", 200);
  const { data } = await api.POST("/project/chat", { body });
  expect(data?.state).toBe("answered");
  expect(data?.statements[0].text).toContain("구현 여부");
  const hits = data?.hits.map((hit) => hit.id);
  expect(data?.statements.flatMap((item) => item.sourceIds)).toEqual(["queue-decision"]);
  expect(hits).toContain("queue-decision");
});

it("returns an empty list for a query with no matching documents", async () => {
  const { data } = await api.POST("/project/search", { body: { query: "해왕성" } });
  expect(data).toEqual({ hits: [] });
});

it("supplies a working current link when a source has changed", async () => {
  const response = await fetch(`http://localhost/api${sourcePath}?${new URLSearchParams({
    ...queueSource, version: "a0",
  })}`);
  await expectContract(response, sourcePath, "get", 409);
  const { latestUrl } = await response.json();
  const latest = await fetch(`http://localhost/api${latestUrl}`);
  await expectContract(latest, sourcePath, "get", 200);
});

it("returns 404 for an unpublished source", async () => {
  const response = await fetch(`http://localhost/api${sourcePath}?${new URLSearchParams({
    ...queueSource, path: "docs/conversations/private.md",
  })}`);
  await expectContract(response, sourcePath, "get", 404);
});

it("returns a retry time when the request is limited", async () => {
  const response = await post("/project/search", { query: "호출 한도" });
  await expectContract(response, "/project/search", "post", 429);
  expect(response.headers.get("Retry-After")).toBe("30");
});

it("rejects whitespace-only questions", async () => {
  const response = await post("/project/chat", { question: "   ", history: [] });
  await expectContract(response, "/project/chat", "post", 422);
});

it("returns 503 when document search fails", async () => {
  const response = await post("/project/search", { query: "검색 장애" });
  await expectContract(response, "/project/search", "post", 503);
});

function post(path: string, body: object) {
  return fetch(`http://localhost/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

it.each([
  ["대기열 생성 장애", "unavailable"],
  ["대기열 검증 장애", "unavailable"],
  ["대기열 근거 부족", "insufficient"],
])("keeps related documents for %s", async (question, state) => {
  const response = await post("/project/chat", { question, history: [] });
  await expectContract(response, "/project/chat", "post", 200);
  const data = await response.json();
  expect(data).toMatchObject({ state, statements: [], hits: [{ id: "queue-decision" }] });
  expect(data).not.toHaveProperty("coverage");
  const source = await fetch(`http://localhost/api${data.hits[0].url}`);
  await expectContract(source, sourcePath, "get", 200);
});

it("returns a fully cited design answer and a partial follow-up about real operating effects", async () => {
  const question = "왜 로그인 전에 줄을 서요?";
  const first = await post("/project/chat", { question, history: [] });
  await expectContract(first, "/project/chat", "post", 200);
  const full = await first.json();
  expect(full).toMatchObject({ state: "answered", coverage: "full" });
  expect(full.statements[0].text).toContain("로그인 요청이 한꺼번에");
  const reasonSources = full.statements[0].sourceIds.map((id: string) =>
    full.hits.find((hit: { id: string }) => hit.id === id));
  expect(reasonSources.map((hit: { heading: string }) => hit.heading)).toEqual(["줄과 로그인의 순서", "배경"]);
  for (const hit of reasonSources) {
    const url = new URL(hit.url, "http://localhost");
    const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
    await expectContract(source, sourcePath, "get", 200);
    expect((await source.json()).sections).toContainEqual(expect.objectContaining({
      id: url.searchParams.get("section"), heading: hit.heading,
    }));
  }

  const followUp = "실제로 운영 효과도 확인했어?";
  const { data: withoutHistory } = await api.POST("/project/chat", {
    body: { question: followUp, history: [] },
  });
  expect(withoutHistory?.state).toBe("insufficient");
  const second = await post("/project/chat", { question: followUp, history: [
    { role: "user", text: question },
    { role: "assistant", text: full.statements[0].text },
  ] });
  await expectContract(second, "/project/chat", "post", 200);
  const partial = await second.json();
  expect(partial).toMatchObject({ state: "answered", coverage: "partial" });
  expect(partial.statements[0].text).toContain("로그인하도록 설계");
  expect(partial.statements[0].text).toContain("실제 운영 효과는 문서에서 확인하지 못했어요");

  for (const reply of [full, partial]) {
    expect(reply.statements.length).toBeGreaterThan(0);
    for (const statement of reply.statements) {
      expect(statement.sourceIds.length).toBeGreaterThan(0);
      for (const id of statement.sourceIds) {
        expect(reply.hits).toContainEqual(expect.objectContaining({ id }));
      }
    }
  }
});

it.each([
  {
    question: "명절에는 왜 로그인 전에 줄을 서고 상담 서버는 어떤 모델을 써요?",
    coverage: "full",
    queueText: /로그인 요청이 한꺼번에/,
    queueSourceId: "queue-decision-line-before-login",
    limitText: null,
  },
  {
    question: "명절 대기열과 상담 서버는 구현됐어?",
    coverage: "partial",
    queueText: /번호표.*로그인/,
    queueSourceId: "queue-decision",
    limitText: /현재 구현 여부를 확인하기 어려워요/g,
  },
  {
    question: "명절 예매는 왜 로그인 전에 줄을 서고 운영 효과는 확인됐어? 상담 서버는 어떤 모델을 써요?",
    coverage: "partial",
    queueText: /로그인 요청이 한꺼번에/,
    queueSourceId: "queue-decision-line-before-login",
    limitText: /실제 운영 효과는 문서에서 확인하지 못했어요/g,
  },
  {
    question: "명절 대기열과 상담 서버의 실제 운영 효과도 확인했어?",
    coverage: "partial",
    queueText: /번호표.*로그인/,
    queueSourceId: "queue-decision",
    limitText: /실제 운영 효과는 문서에서 확인하지 못했어요/g,
  },
])("answers both topics within three sentences for $question", async ({
  question, coverage, queueText, queueSourceId, limitText,
}) => {
  const response = await post("/project/chat", { question, history: [] });
  await expectContract(response, "/project/chat", "post", 200);
  const data: components["schemas"]["ProjectRagChatResponse"] = await response.json();
  expect(data).toMatchObject({ state: "answered", coverage });

  const { statements, hits } = data;
  const answer = statements.map(({ text }) => text).join(" ");
  const sentences = new Intl.Segmenter("ko", { granularity: "sentence" }).segment(answer);
  expect([...sentences].length).toBeLessThanOrEqual(3);
  expect(statements).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: expect.stringMatching(queueText), sourceIds: expect.arrayContaining([queueSourceId]) }),
    expect.objectContaining({ text: expect.stringMatching(/gemini-3\.5-flash.*gemini-embedding-001/), sourceIds: ["llm-decision"] }),
  ]));
  if (limitText) expect(answer.match(limitText)).toHaveLength(1);

  expect(hits).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: queueSourceId,
      url: expect.stringContaining("path=docs%2Fadr%2F0008-holiday-queue.md"),
    }),
    expect.objectContaining({
      id: "llm-decision",
      url: expect.stringContaining("path=docs%2Fadr%2F0011-support-llm.md&version=b1&section=decision"),
    }),
  ]));
  for (const id of new Set(statements.flatMap(({ sourceIds }) => sourceIds))) {
    const hit = hits.find((candidate) => candidate.id === id);
    expect(hit).toBeDefined();
    const url = new URL(hit?.url ?? "", "http://localhost");
    const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
    await expectContract(source, sourcePath, "get", 200);
    expect((await source.json()).sections).toContainEqual(expect.objectContaining({
      id: url.searchParams.get("section"), heading: hit?.heading,
    }));
  }
});

it("accepts legacy answers without coverage and rejects unknown coverage values", async () => {
  const response = await post("/project/chat", { question: queueQuestion, history: [] });
  const { state, statements, hits } = await response.json();
  const validate = await responseValidator(contract, "/project/chat", "post", "200");
  expect(validate({ state, statements, hits })).toBe(true);
  expect(validate({ state, statements, hits, coverage: "full" })).toBe(true);
  expect(validate({ state, statements, hits, coverage: "unknown" })).toBe(false);
  expect(validate({ state, statements, hits, coverage: null })).toBe(false);
  for (const state of ["insufficient", "unavailable"]) {
    expect(validate({ state, statements: [], hits, coverage: "partial" })).toBe(false);
  }
});

it("names the answer and embedding models supported by the cited section", async () => {
  const { data } = await api.POST("/project/chat", {
    body: { question: "ADR 0011에서 어떤 모델을 써?", history: [] },
  });
  expect(data?.state).toBe("answered");
  const statement = data?.statements[0];
  const citation = data?.hits.find((hit) => hit.id === statement?.sourceIds[0]);
  expect(citation).toBeDefined();
  const url = new URL(citation!.url, "http://localhost");
  const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
  await expectContract(source, sourcePath, "get", 200);
  const { sections } = await source.json();
  const section = sections.find((entry: { id: string }) => entry.id === url.searchParams.get("section"));
  for (const model of ["gemini-3.5-flash", "gemini-embedding-001"]) {
    expect(statement?.text).toContain(model);
    expect(section?.text).toContain(model);
  }
});

it.each([
  ["상담 서버는 어떤 프레임워크로 만들고 실제 운영 효과도 확인했어?", "FastAPI"],
  ["FastAPI를 쓰도록 설계했고 실제 운영 효과도 확인했어?", "FastAPI"],
  ["상담 서버는 어떤 모델을 쓰고 실제 운영 효과도 확인했어?", "gemini-3.5-flash"],
  ["Gemini를 사용했는지와 실제 운영 효과를 알려줘", "gemini-3.5-flash"],
])("cites the support design and limits operating-effect claims for %s", async (question, technology) => {
  const response = await post("/project/chat", { question, history: [] });
  await expectContract(response, "/project/chat", "post", 200);
  const data: components["schemas"]["ProjectRagChatResponse"] = await response.json();
  expect(data).toMatchObject({ state: "answered", coverage: "partial" });
  expect(data.statements[0]).toMatchObject({
    text: expect.stringContaining(technology),
    sourceIds: ["llm-decision"],
  });
  expect(data.statements.map(({ text }) => text).join(" "))
    .toContain("실제 운영 효과는 문서에서 확인하지 못했어요.");

  const hit = data.hits.find(({ id }) => id === "llm-decision");
  expect(hit?.url).toContain("path=docs%2Fadr%2F0011-support-llm.md");
  const url = new URL(hit?.url ?? "", "http://localhost");
  const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
  await expectContract(source, sourcePath, "get", 200);
  expect((await source.json()).sections).toContainEqual(expect.objectContaining({
    id: url.searchParams.get("section"),
    text: expect.stringContaining(technology),
  }));
});

it.each([
  { question: "상담 서버의 실제 운영 효과도 확인했어?", history: [] },
  { question: "FastAPI 상담 서버의 실제 운영 효과는 어땠어?", history: [] },
  { question: "Gemini 모델의 실제 운영 효과는 어땠어?", history: [] },
  { question: "FastAPI를 사용한 상담 서버의 실제 운영 효과는 어땠어?", history: [] },
  {
    question: "실제 운영 효과도 확인했어?",
    history: [{ role: "user", text: "상담 서버는 어떤 프레임워크로 만들었어?" }],
  },
])("keeps support operating-effect-only questions insufficient for $question", async (body) => {
  const response = await post("/project/chat", body);
  await expectContract(response, "/project/chat", "post", 200);
  const data = await response.json();
  expect(data).toMatchObject({ state: "insufficient", statements: [], hits: [{ id: "llm-decision" }] });
  expect(data).not.toHaveProperty("coverage");
});

const technologySources = [
  { path: "docs/adr/0002-booking-backend-framework.md", technologies: ["Java", "Spring Boot"] },
  { path: "docs/adr/0011-support-llm.md", technologies: ["FastAPI", "Vertex AI", "Gemini"] },
  { path: "docs/adr/0012-frontend-apps.md", technologies: ["React", "TypeScript", "Vite"] },
];

it.each(["어떤 프레임워크를 사용했나요?", "이 프로젝트는 어떤 기술을 사용했어요?"])(
  "answers the project overview with each ADR's decision for %s", async (question) => {
    const result = await post("/project/chat", { question, history: [] });
    await expectContract(result, "/project/chat", "post", 200);
    const data: components["schemas"]["ProjectRagChatResponse"] = await result.json();
    expect(data).toMatchObject({ state: "answered", coverage: "full" });
    expect(data.statements).toHaveLength(3);
    const answer = data.statements.map(({ text }) => text).join(" ");
    expect([...new Intl.Segmenter("ko", { granularity: "sentence" }).segment(answer)]).toHaveLength(3);
    expect(answer).toContain("설계");

    for (const [index, { path, technologies }] of technologySources.entries()) {
      const statement = data.statements[index];
      expect(statement.sourceIds).toHaveLength(1);
      const hit = data.hits.find(({ id }) => id === statement.sourceIds[0]);
      const url = new URL(hit?.url ?? "", "http://localhost");
      expect(url.searchParams.get("path")).toBe(path);
      expect(url.searchParams.get("section")).toBe("decision");
      const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
      await expectContract(source, sourcePath, "get", 200);
      const document: components["schemas"]["ProjectRagSourceResponse"] = await source.json();
      const section = document.sections.find(({ id }) => id === "decision");
      for (const technology of technologies) {
        expect(statement.text).toContain(technology);
        expect(section?.text.toLowerCase()).toContain(technology === "Vertex AI" ? "vertex" : technology.toLowerCase());
      }
    }
  },
);

it.each([
  ["예약·결제는 어떤 프레임워크를 사용했나요?", 0],
  ["상담 서버는 어떤 기술을 사용했어요?", 1],
  ["프론트엔드는 어떤 프레임워크를 써요?", 2],
])("keeps scoped answers about %s focused", async (question, index) => {
  const { data } = await api.POST("/project/chat", { body: { question, history: [] } });
  const { path, technologies } = technologySources[index];
  expect(data).toMatchObject({ state: "answered", coverage: "full" });
  expect(data?.hits).toHaveLength(1);
  expect(new URL(data?.hits[0].url ?? "", "http://localhost").searchParams.get("path")).toBe(path);
  for (const technology of technologies) expect(data?.statements[0].text).toContain(technology);
});

it("cites the booking decision for a direct Spring Boot rationale and an immediate why follow-up", async () => {
  const spring = "Spring Boot는 어디에 사용했어요?";
  const first = await api.POST("/project/chat", { body: { question: spring, history: [] } });
  expect(first.data?.statements[0]?.text).toContain("예약·결제");
  const history = [
    { role: "user", text: spring },
    { role: "assistant", text: first.data?.statements[0].text ?? "" },
  ] satisfies components["schemas"]["ProjectRagTurn"][];

  for (const body of [
    { question: "왜 Spring Boot를 선택했나요?", history: [] },
    { question: "왜 그걸 선택했어요?", history },
  ]) {
    const { data } = await api.POST("/project/chat", { body });
    expect(data).toMatchObject({ state: "answered", coverage: "full" });
    expect(data?.statements[0].text).toMatch(/트랜잭션.*롤백.*복구.*테스트/);
    expect(data?.statements[0].sourceIds).toEqual([data?.hits[0].id]);
    const url = new URL(data?.hits[0].url ?? "", "http://localhost");
    expect(url.searchParams.get("path")).toBe(technologySources[0].path);
    expect(url.searchParams.get("section")).toBe("decision");
  }
  const { data } = await api.POST("/project/chat", { body: { question: "왜 그걸 선택했어요?", history: [] } });
  expect(data?.state).toBe("insufficient");
  const unrelated = await api.POST("/project/chat", { body: { question: "왜 바다가 파래요?", history } });
  expect(unrelated.data?.state).toBe("insufficient");
});

it.each(["기술 스택", "프레임워크", "tech stack"])("returns the technology decisions in a manual search for %s", async (query) => {
  const { data } = await api.POST("/project/search", { body: { query } });
  expect(data?.hits.map(({ url }) => new URL(url, "http://localhost").searchParams.get("path")))
    .toEqual(technologySources.map(({ path }) => path));
});

it.each(["큐 설계", "큐 설계는 어떻게 했어요?"])("answers %s from the holiday booking queue decision", async (question) => {
  const { data } = await api.POST("/project/chat", { body: { question, history: [] } });
  expect(data).toMatchObject({ state: "answered", coverage: "full" });
  const text = data?.statements.map((statement) => statement.text).join(" ") ?? "";
  expect(text).toMatch(/명절 예매.*번호표.*폴링.*입장권/);
  expect(text).toMatch(/Redis.*pointer.*빈자리.*초당/);
  expect([...new Intl.Segmenter("ko", { granularity: "sentence" }).segment(text)]).toHaveLength(3);
  expect(data?.statements.flatMap((statement) => statement.sourceIds)).toEqual(Array(3).fill("queue-decision"));
  const url = new URL(data?.hits[0].url ?? "", "http://localhost");
  expect(Object.fromEntries(url.searchParams)).toMatchObject(queueSource);
  const source = await fetch(`http://localhost/api${url.pathname}${url.search}`);
  await expectContract(source, sourcePath, "get", 200);
  expect((await source.json()).sections).toContainEqual(expect.objectContaining({
    id: "decision", text: expect.stringMatching(/번호표.*폴링.*순번 계산.*Redis.*입장 제어.*`pointer`.*초당 최대/s),
  }));
});

it("finds the holiday queue decision for a manual queue design search", async () => {
  const { data } = await api.POST("/project/search", { body: { query: "큐 설계" } });
  expect(data?.hits).toMatchObject([{ id: "queue-decision", heading: "결정" }]);
});

it.each(["메시지 큐 설계는 어떻게 했어요?", "메시지 대기열 설계는 어떻게 했어요?"])(
  "does not describe holiday admissions as the design of a message queue for %s", async (question) => {
    const { data } = await api.POST("/project/chat", { body: { question, history: [] } });
    expect(data).toEqual({ state: "insufficient", statements: [], hits: [] });
  },
);
