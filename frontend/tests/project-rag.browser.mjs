import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

async function openProjectBrowser(t, useMock) {
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    cacheDir: "node_modules/.vite-project-rag-browser",
    define: { "import.meta.env.VITE_USE_MOCK": JSON.stringify(String(useMock)) },
    server: { host: "127.0.0.1", hmr: false },
  });
  const browser = await chromium.launch().catch(async (error) => {
    await server.close();
    throw error;
  });
  t.after(async () => {
    try {
      await browser.close();
    } finally {
      await server.close();
    }
  });
  const httpServer = server.httpServer;
  assert(httpServer);
  // Vite's listen() falls back to its default port when passed 0.
  const listening = once(httpServer, "listening");
  httpServer.listen(0, "127.0.0.1");
  await listening;
  const address = httpServer.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const context = await browser.newContext();
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  return { origin, context, page };
}

test("project chat sends the previous exchange and keeps it through same-tab navigation", async (t) => {
  const { origin, context, page } = await openProjectBrowser(t, true);
  const firstQuestion = "명절에 접속자가 몰리면 어떻게 처리해?";
  const followUp = "그게 지금 구현됐어?";
  const chatLog = page.getByRole("log", { name: "프로젝트 대화" });
  const firstAnswer = chatExchange(page, firstQuestion).getByText(/대기열 번호표를 먼저 받고/);
  const secondAnswer = chatExchange(page, followUp).getByText(/현재 구현 여부를 확인하기 어려워요/);

  await page.goto(origin);
  await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).click();
  await openChat(page);
  await submitQuestion(page, firstQuestion);
  await firstAnswer.waitFor();

  const [request] = await Promise.all([
    page.waitForRequest((request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/api/project/chat"),
    submitQuestion(page, followUp),
  ]);
  const payload = request.postDataJSON();
  assert.equal(payload.question, followUp);
  assert.deepEqual(payload.history.map(({ role }) => role), ["user", "assistant"]);
  assert.equal(payload.history[0].text, firstQuestion);
  assert.match(payload.history[1].text, /대기열 번호표를 먼저 받고/);
  assert((await firstAnswer.innerText()).startsWith(payload.history[1].text));
  await secondAnswer.waitFor();

  await page.getByRole("link", { name: "Tourist", exact: true }).click();
  await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).waitFor();
  await page.goBack();
  await openChat(page);
  await firstAnswer.waitFor();
  await secondAnswer.waitFor();

  const freshTab = await context.newPage();
  await freshTab.goto(`${origin}/project`);
  await openChat(freshTab);
  assert.equal(await freshTab.getByRole("log").innerText(), "");
  await freshTab.close();

  await page.getByRole("button", { name: "새 대화" }).click();
  assert.equal(await chatLog.innerText(), "");
  await page.getByRole("link", { name: "Tourist", exact: true }).click();
  await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).click();
  await openChat(page);
  assert.equal(await chatLog.innerText(), "");
});

test("support chat answers explicit design requests and shows related sources for effects alone", async (t) => {
  const { origin, page } = await openProjectBrowser(t, true);
  await page.goto(`${origin}/project`);
  await openChat(page);

  const mixed = "상담 서버는 어떤 프레임워크로 만들고 실제 운영 효과도 확인했어?";
  await submitQuestion(page, mixed);
  const partial = chatExchange(page, mixed);
  await partial.getByText("질문의 일부만 문서에서 확인했어요.").waitFor();
  await partial.getByText(/FastAPI를 사용하고.*실제 운영 효과는 문서에서 확인하지 못했어요/).waitFor();

  for (const question of ["실제 운영 효과도 확인했어?", "FastAPI 상담 서버의 실제 운영 효과는 어땠어?"]) {
    await submitQuestion(page, question);
    const insufficient = chatExchange(page, question);
    await insufficient.getByText("이 질문에 답할 근거를 찾지 못했어요.").waitFor();
    await insufficient.getByRole("link", { name: /ADR 0011/ }).waitFor();
    assert.equal(await insufficient.getByText("질문의 일부만 문서에서 확인했어요.").count(), 0);
  }
});

test("only partial answers show a coverage notice and each citation opens its own section", async (t) => {
  const { origin, context, page } = await openProjectBrowser(t, false);
  const title = "ADR 0008 · 명절 예매 대기열";
  const sections = [
    { id: "reason", heading: "줄과 로그인의 순서", text: "회원 서버가 대기열 뒤에서 보호된다." },
    { id: "decision", heading: "결정", text: "대기 신청 → 번호표 → 입장권 → 로그인." },
  ];
  const hits = sections.map(({ id, heading, text }) => ({
    id, title, heading, excerpt: text, kind: "adr", status: "accepted",
    url: `/project/source?${new URLSearchParams({
      path: "docs/adr/0008-holiday-queue.md", version: "a1", section: id,
    })}`,
  }));
  const cases = [
    ["왜 로그인 전에 줄을 서요?", "예매 시작 때 로그인 요청이 한꺼번에 몰리는 것을 줄이기 위해서예요.", "full"],
    ["실제로 운영 효과도 확인했어?", "입장할 차례가 되면 로그인하도록 설계했어요. 실제 운영 효과는 문서에서 확인하지 못했어요.", "partial"],
    ["이전 형식의 답변", "명절 예매는 로그인 전에 번호표를 받도록 설계했어요."],
  ];
  await context.route("**/api/project/chat", async (route) => {
    const { question } = route.request().postDataJSON();
    const [, answerText, coverage] = cases.find(([input]) => input === question);
    await route.fulfill({ json: {
      state: "answered", coverage,
      statements: [{ text: answerText, sourceIds: hits.map(({ id }) => id) }],
      hits,
    } });
  });
  await context.route("**/api/project/source?*", (route) => route.fulfill({ json: { title, sections } }));
  await context.route("**/api/member/auth/refresh", (route) => route.fulfill({ status: 401 }));

  await page.goto(`${origin}/project`);
  await openChat(page);
  for (const [question, answerText, coverage] of cases) {
    const exchange = chatExchange(page, question);
    await submitQuestion(page, question);
    const statement = exchange.locator("p").filter({ hasText: answerText }).first();
    await statement.waitFor();
    const notice = exchange.getByText("질문의 일부만 문서에서 확인했어요.", { exact: true });
    assert.equal(await notice.count(), coverage === "partial" ? 1 : 0);

    if (coverage === "full") {
      assert.equal(await statement.getByRole("link").count(), 2);
      for (const hit of hits) {
        const [sourcePage] = await Promise.all([
          context.waitForEvent("page"),
          statement.getByRole("link", { name: `${title} / ${hit.heading}`, exact: true }).click(),
        ]);
        const heading = sourcePage.getByRole("heading", { name: hit.heading, exact: true });
        await heading.waitFor();
        assert.equal(await heading.getAttribute("aria-current"), "location");
        assert.equal(new URL(sourcePage.url()).searchParams.get("section"), hit.id);
        await sourcePage.close();
      }
    }
  }
});

function chatExchange(page, question) {
  return page.getByRole("log", { name: "프로젝트 대화" }).locator(":scope > div")
    .filter({ has: page.getByText(question, { exact: true }) });
}

function openChat(page) {
  return page.getByRole("button", { name: "프로젝트 질문" }).click();
}

async function submitQuestion(page, question) {
  await page.getByRole("textbox", { name: "질문" }).fill(question);
  await page.getByRole("button", { name: "질문 보내기" }).click();
}
