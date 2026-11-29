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
