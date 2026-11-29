import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

test("project chat keeps history through navigation and opens document sources", async (t) => {
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    cacheDir: "node_modules/.vite-project-rag-browser",
    define: { "import.meta.env.VITE_USE_MOCK": JSON.stringify("true") },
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
  const firstQuestion = "명절에 접속자가 몰리면 어떻게 처리해?";
  const followUp = "그게 지금 구현됐어?";
  const chatLog = page.getByRole("log", { name: "프로젝트 대화" });
  const firstAnswer = chatLog.getByText(/대기열 번호표를 먼저 받고/);
  const secondAnswer = chatLog.getByText(/현재 구현 여부를 확인하기 어려워요/);

  await page.goto(origin);
  await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).click();
  await page.getByRole("searchbox", { name: "검색어" }).fill("ADR 0011");
  await page.getByRole("button", { name: "검색", exact: true }).click();
  const [source] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: /ADR 0011.*결정/ }).click(),
  ]);
  assert.equal(new URL(source.url()).pathname, "/project/source");
  await source.getByRole("heading", { name: /ADR 0011/ }).waitFor();
  assert.equal(await source.getByRole("heading", { name: "결정", exact: true }).getAttribute("aria-current"), "location");
  await source.close();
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

  await page.getByRole("link", { name: "Tourist 메인으로", exact: true }).click();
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
  await page.getByRole("link", { name: "Tourist 메인으로", exact: true }).click();
  await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).click();
  await openChat(page);
  assert.equal(await chatLog.innerText(), "");
});

function openChat(page) {
  return page.getByRole("button", { name: "프로젝트 질문" }).click();
}

async function submitQuestion(page, question) {
  await page.getByRole("textbox", { name: "질문" }).fill(question);
  await page.getByRole("button", { name: "질문 보내기" }).click();
}
