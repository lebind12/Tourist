import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { capture, mockBrowser } from "./mock-browser.mjs";

test("mock admin displays ordered lab stages, saves a draft, and compares two runs", async (t) => {
  const previous = process.env.VITE_SUPPORT_LOCAL_LAB;
  process.env.VITE_SUPPORT_LOCAL_LAB = "true";
  t.after(() => {
    if (previous === undefined) delete process.env.VITE_SUPPORT_LOCAL_LAB;
    else process.env.VITE_SUPPORT_LOCAL_LAB = previous;
  });
  const { page } = await mockBrowser(t);
  await page.goto("/admin/support-lab");
  const run = async (question) => {
    await page.getByRole("textbox", { name: "질문", exact: true }).fill(question);
    await page.getByRole("button", { name: "질문 실행" }).click();
    await page.getByText("평가 문항 초안으로 저장").waitFor();
  };
  await run("설 열차표 취소하면 수수료 있어요?");
  await page.getByText("평가 문항 초안으로 저장").click();
  await page.getByRole("textbox", { name: "정답 요지" }).fill("출발 2일 전 23:59까지 무료");
  await page.getByRole("textbox", { name: "정답 조항 번호" }).fill("4.2");
  await page.getByRole("button", { name: "초안 저장" }).click();
  await page.getByText("평가 문항 초안을 저장했어요.").waitFor();
  await run("명절 승차권 무료 마감은 언제인가요?");
  await page.getByRole("button", { name: "두 실행 비교" }).click();
  assert.equal(await page.getByRole("list", { name: "추적 단계" }).count(), 2);
  await capture(page, "support-lab-mock-comparison");
});

test("real lab records three Vertex traces", {
  skip: !process.env.TOURIST_TRACE_REAL_URL, timeout: 180_000,
}, async (t) => {
  const browser = await chromium.launch({ ...(process.env.TOURIST_TRACE_CHROME && { channel: "chrome" }) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(60_000);
  await page.goto(process.env.TOURIST_TRACE_REAL_URL);
  const questions = [
    ["설 열차표 취소하면 수수료 있어요?", /23:59|23시\s*59분/, "model"],
    ["서울 오늘 밤 날씨 알려 주세요.", /규정에서 찾지 못했어요/, "grounding"],
    ["장바구니에 객실을 담으면 객실이 확정되나요?", /예약.*시작|홀드/, "search"],
  ];
  const transcript = [];
  for (const [question, expectation, stage] of questions) {
    await page.getByRole("textbox", { name: "질문", exact: true }).fill(question);
    await page.getByRole("button", { name: "질문 실행" }).click();
    await page.getByText("평가 문항 초안으로 저장").waitFor();
    const answer = await page.locator(".trace-answer p").textContent();
    const stats = await page.locator(".trace-totals").textContent();
    const id = await page.locator(".trace-id code").textContent();
    await page.locator(`.trace-step`).filter({
      has: page.locator("summary strong").getByText({
        model: "모델 호출", grounding: "근거 검증", search: "조항 검색",
      }[stage], { exact: true }),
    }).locator(":scope > summary").click();
    await capture(page, "support-lab-live-" + stage);
    transcript.push({ question, answer, stats, id, pass: expectation.test(answer ?? "") });
  }
  console.log(JSON.stringify(transcript, null, 2));
  assert.ok(transcript.every((row) => row.pass));
});
