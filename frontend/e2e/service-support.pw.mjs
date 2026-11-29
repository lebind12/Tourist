import assert from "node:assert/strict";
import { test } from "node:test";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { capture, mockBrowser } from "./mock-browser.mjs";

test("support cancellation on an open map opens the linked transport search", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  page.setDefaultTimeout(20_000);
  await provideMapTiles(context);
  await page.goto("/cart");
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  await page.goto("/?q=해운대");
  await page.locator('[data-map-ready="true"][data-map-idle="true"]').waitFor();
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  const chat = page.getByRole("region", { name: "Tourist 상담" });
  await chat.getByRole("button", { name: "문의하기", exact: true }).click();
  await chat.getByRole("log", { name: "상담 메시지" }).waitFor();
  await chat.getByRole("button", { name: "취소·환불 규정", exact: true }).click();
  await chat.getByRole("button", { name: "취소 확인 화면으로", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "예약을 취소할까요?" });
  await confirmation.getByText("예상 환불 금액", { exact: true }).last().waitFor();
  await confirmation.getByRole("button", { name: "예약 취소 확정", exact: true }).click();
  await page.getByRole("dialog", { name: "예약 취소 완료" }).getByRole("link", { name: "교통편 다시 검색하기" }).click();
  await page.waitForURL((url) => url.searchParams.get("view") === "transport");
  await page.getByRole("complementary", { name: /가는 교통편/ }).getByLabel("출발 날짜").waitFor();
});

test("a completed cancellation from support opens the shared reservation result", async (t) => {
  const { page } = await mockBrowser(t);
  await page.goto("/cart");
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  const chat = page.getByRole("region", { name: "Tourist 상담" });
  await chat.getByRole("button", { name: "문의하기" }).click();
  await chat.getByRole("button", { name: "취소·환불 규정" }).click();
  await chat.getByRole("button", { name: "취소 확인 화면으로" }).click();
  await page.getByRole("dialog", { name: "예약을 취소할까요?" })
    .getByRole("button", { name: "예약 취소 확정" }).click();
  const receipt = page.getByRole("dialog", { name: "예약 취소 완료" });
  await receipt.getByText("환불 금액", { exact: true }).waitFor();
  await page.waitForURL("/cart");
  await receipt.getByRole("link", { name: "장바구니", exact: true }).click();
  await chat.waitFor({ state: "hidden" });
  await page.waitForURL("/cart");
});

test("conversation 1042 moves from chatbot to an agent in the same browser", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  let socketTickets = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/socket-ticket")) socketTickets++;
  });
  await page.clock.setFixedTime(new Date("2027-01-26T12:00:00+09:00"));
  await page.goto("/");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  await page.getByRole("button", { name: "체험 계정" }).waitFor();
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  const chat = page.getByRole("region", { name: "Tourist 상담" });
  await chat.getByText("평일 10:00~18:00").waitFor();
  await chat.getByText(/공개 관리자 화면/).waitFor();
  await capture(page, "a7-chat-home");
  await chat.getByRole("button", { name: "문의하기" }).click();
  await chat.getByText(/#1042/).waitFor();
  await chat.getByRole("button", { name: "취소·환불 규정" }).click();
  await chat.getByText(/출발 2일 전까지 취소하면/).waitFor();
  const citation = chat.getByRole("button", { name: "규정 4.2 명절 승차권 취소" });
  await citation.click();
  await chat.getByRole("region", { name: "규정 본문" }).waitFor();
  await chat.getByRole("button", { name: "도움이 되지 않았어요" }).click();
  await chat.getByRole("button", { name: "도움이 되지 않았어요", pressed: true }).waitFor();
  await capture(page, "a7-chat-bot-answer");
  await citation.click();
  await chat.getByRole("button", { name: "취소 확인 화면으로" }).click();
  const cancellation = page.getByRole("dialog", { name: "예약을 취소할까요?" });
  await cancellation.getByText("₩107,640", { exact: true }).waitFor();
  await cancellation.getByRole("button", { name: "예약 유지" }).click();

  const typeMessage = async (text) => {
    await chat.getByRole("textbox", { name: "상담 메시지" }).fill(text);
    await chat.getByRole("button", { name: "보내기", exact: true }).click();
  };
  await typeMessage("좌석을 다른 날로 바꿀 수는 없나요?");
  await chat.getByText(/날짜를 변경할 수 없어요/).waitFor();
  await chat.getByRole("button", { name: "상담원 연결", exact: true }).click();
  await chat.getByText(/상담원에게 인계됨/).waitFor();
  assert.equal(socketTickets, 0);
  await chat.getByText(/사용자 요청/).waitFor();
  await chat.getByText(/상담원 연결을 기다리고 있어요/).waitFor();
  await chat.getByText(/상담원 연결을 기다리고 있어요/).scrollIntoViewIfNeeded();
  await capture(page, "a7-chat-handoff");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  let hiddenPolls = 0;
  function countPoll(request) {
    if (request.method() === "GET" && request.url().includes("/api/support/conversations/1042")) hiddenPolls++;
  }
  page.on("request", countPoll);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 2200)));
  assert.equal(hiddenPolls, 0);
  page.off("request", countPoll);
  await page.evaluate(() => Reflect.deleteProperty(document, "hidden"));

  const admin = await context.newPage();
  await admin.goto("/admin");
  await admin.getByRole("heading", { name: "Tourist 관리" }).waitFor();
  const response = await admin.evaluate(async () => {
    const login = await fetch("/api/admin/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin-demo", password: "tourist-demo" }) });
    if (!login.ok) throw new Error("관리자 로그인 실패");
    const { accessToken } = await login.json();
    const root = "/api/admin/support/conversations/1042";
    async function call(path, method = "GET", body) {
      const response = await fetch(root + path, { method,
        headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(path + " " + response.status);
      return response.json();
    }
    globalThis.resolveDemoConversation = () => call("/resolution", "PUT");
    const ticket = await call("");
    const assigned = await call("/assignment", "PUT");
    await call("/messages", "POST", { text: "안녕하세요, 상담원 민지예요. 다른 날짜의 좌석을 함께 확인해 드릴까요?" });
    return { state: ticket.conversation.status, agent: assigned.agent };
  });
  assert.deepEqual(response, { state: "WAITING_AGENT", agent: "민지" });
  await page.bringToFront();
  await chat.getByText(/상담원 민지예요/).waitFor();
  await chat.getByText("상담 중", { exact: true }).waitFor();
  await chat.getByText(/상담원 민지예요/).scrollIntoViewIfNeeded();
  await capture(page, "a7-chat-agent");
  await typeMessage("네 확인 부탁드려요");
  await chat.getByText("네 확인 부탁드려요", { exact: true }).waitFor();
  await admin.evaluate(() => globalThis.resolveDemoConversation());
  await page.bringToFront();
  await chat.getByText("상담은 어떠셨나요?").waitFor();
  await chat.getByRole("button", { name: "좋았어요" }).click();
  await chat.getByRole("button", { name: "좋았어요", pressed: true }).waitFor();
  await capture(page, "a7-chat-resolved");
  await chat.getByRole("button", { name: "대화 목록으로" }).click();
  await chat.getByRole("heading", { name: "지난 대화" }).waitFor();
  await chat.getByRole("button", { name: /예약 상담/ }).click();
  await chat.getByRole("button", { name: "좋았어요", pressed: true }).waitFor();
  await page.keyboard.press("Escape");
  await chat.waitFor({ state: "hidden" });
});

test("a guest can resume contact after signing in", async (t) => {
  const { page } = await mockBrowser(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto("/");
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  await page.getByRole("button", { name: "문의하기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /체험 계정으로/ }).click();
  await page.getByRole("textbox", { name: "상담 메시지" }).waitFor();
  await page.getByRole("button", { name: "홈", exact: true }).click();
  await page.getByRole("button", { name: "이어서 보기" }).click();
  await page.getByRole("textbox", { name: "상담 메시지" }).waitFor();
  const panel = await page.getByRole("region", { name: "Tourist 상담" }).boundingBox();
  assert.ok(panel && panel.x >= 0 && panel.x + panel.width <= 390);
});
