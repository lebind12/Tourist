import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const origin = process.env.TOURIST_RELEASE_ORIGIN;
const captures = process.env.TOURIST_RELEASE_CAPTURES;
const removedApi = /^\/api\/(?:support|project|admin\/(?:support|bot-metrics))/;

test("built release keeps service and management entry points usable without support", { timeout: 45_000 }, async (t) => {
  assert.ok(origin, "Set TOURIST_RELEASE_ORIGIN to the running release rehearsal.");
  const browser = await chromium.launch({ executablePath: process.env.TOURIST_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(10_000);
  const removedRequests = [];
  page.on("request", (request) => {
    if (removedApi.test(new URL(request.url()).pathname)) removedRequests.push(request.url());
  });
  page.on("websocket", (socket) => removedRequests.push(socket.url()));

  await page.goto(origin);
  await page.getByRole("heading", { name: "어디로 떠나 볼까요?" }).waitFor();
  const adminEntry = page.getByRole("link", { name: "관리자", exact: true });
  assert.equal(await adminEntry.getAttribute("href"), "/admin");
  await capture(page, "home");
  await adminEntry.focus();
  await adminEntry.press("Enter");
  await page.waitForURL("**/admin");
  await page.getByRole("heading", { name: "관리자 로그인" }).waitFor();
  assert.equal(await page.getByRole("navigation", { name: "관리 메뉴" }).count(), 0);
  assert.equal((await page.request.get(new URL("/api/admin/payments", origin).href)).status(), 401);
  await capture(page, "admin-login");
  assert.equal(await page.getByRole("button", { name: "상담 챗봇" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "프로젝트 문서 검색과 질문" }).count(), 0);
  await page.goto(new URL("/project/source?path=test", origin).href);
  await page.getByRole("heading", { name: "길을 잃었어요" }).waitFor();

  await page.goto(new URL("/admin/inbox", origin).href);
  await page.getByRole("heading", { name: "관리자 로그인" }).waitFor();
  assert.equal(await page.getByText("상담 처리", { exact: true }).count(), 0);
  const [login] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/admin/auth/login"),
    page.getByRole("button", { name: "로그인", exact: true }).click(),
  ]);
  assert.equal(login.status(), 200);
  await page.waitForURL("**/admin/queue");
  const navigation = page.getByRole("navigation", { name: "관리 메뉴" });
  assert.deepEqual(await navigation.getByRole("link").allTextContents(),
    ["대기열 관제", "숙소 결제·대사", "행사 관리", "트래픽 생성"]);
  await capture(page, "admin");

  for (const [label, path] of [["숙소 결제·대사", "/admin/payments"], ["행사 관리", "/admin/events"],
    ["트래픽 생성", "/admin/traffic/runs/current"]]) {
    const [response] = await Promise.all([
      page.waitForResponse((reply) => new URL(reply.url()).pathname === `/api${path}`),
      navigation.getByRole("link", { name: label }).click(),
    ]);
    assert.equal(response.status(), 200, path);
    if (path === "/admin/payments") {
      const report = await response.json();
      assert.equal(typeof report.counts.confirmed, "number");
      await page.getByRole("heading", { name: "숙소 결제·대사", exact: true }).waitFor();
      await page.getByText("결과를 확인하는 동안 객실 홀드를 유지해요.", { exact: true }).waitFor();
      await page.getByRole("img", { name: "결제 상태 흐름" }).waitFor();
      await capture(page, "payments");
    }
  }
  for (const path of ["/admin/support-traces", "/admin/support-lab", "/admin/bot-metrics"]) {
    await page.goto(new URL(path, origin).href);
    await page.waitForURL("**/admin/queue");
  }

  const [holiday] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/holiday/events/seollal"),
    page.goto(new URL("/holiday", origin).href),
  ]);
  assert.equal(holiday.status(), 200);
  await capture(page, "holiday");
  assert.deepEqual(removedRequests, []);
});

async function capture(page, name) {
  if (!captures) return;
  await mkdir(captures, { recursive: true });
  await page.screenshot({ path: join(captures, `${name}.png`), animations: "disabled" });
}
