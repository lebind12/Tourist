import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";
import { capture } from "./mock-browser.mjs";

const queuePath = "/api/holiday/events/seollal/queue-tickets";
const preview = "t08-preview";

test("connected holiday admission, login, and console use the running services", { timeout: 65_000 }, async (t) => {
  const token = process.env.TOURIST_QUEUE_LOCAL_ADMIN_TOKEN;
  assert.ok(token, "Set TOURIST_QUEUE_LOCAL_ADMIN_TOKEN to the queue-app's configured token");
  process.env.VITE_USE_MOCK = "false";
  process.env.VITE_QUEUE_LOCAL_ADMIN = "true";
  const server = await createServer({
    root: new URL("..", import.meta.url).pathname,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    baseURL: `http://127.0.0.1:${server.httpServer.address().port}`,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const holiday = await context.newPage();
  const admin = await context.newPage();
  holiday.setDefaultTimeout(25_000);
  admin.setDefaultTimeout(15_000);
  const requests = [];
  holiday.on("request", (request) => requests.push(new URL(request.url()).pathname));

  await holiday.goto(`/holiday/${preview}`);
  await holiday.getByRole("timer", { name: "예매 오픈까지" }).waitFor();
  assert.ok(await holiday.getByRole("button", { name: "줄 서기" }).isDisabled());
  assert.equal((await context.request.post(`/api/holiday/events/${preview}/queue-tickets`)).status(), 409);
  assert.equal(await holiday.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
  await capture(holiday, "b-event-countdown");

  await admin.goto("/admin/queue");
  await admin.getByLabel("관제 토큰").fill("invalid-token");
  await admin.getByRole("button", { name: "로그인" }).click();
  await admin.getByText("관제 토큰을 확인해 주세요.").waitFor();
  await admin.getByLabel("관제 토큰").fill(token);
  await admin.getByRole("button", { name: "로그인" }).click();
  await admin.getByRole("heading", { name: "대기열 관제" }).waitFor();
  await admin.getByRole("heading", { name: "남은 입장 정원" }).waitFor();

  await admin.getByRole("link", { name: "행사 관리" }).click();
  await admin.getByRole("heading", { name: "행사 관리" }).waitFor();
  await admin.getByText(preview, { exact: true }).waitFor();
  await capture(admin, "c-events");
  await admin.getByRole("button", { name: /연결 시험 행사 상세 보기/ }).click();
  await admin.getByText("1인 예매 제한", { exact: true }).waitFor();
  assert.ok(await admin.getByRole("button", { name: "행사 삭제" }).isDisabled());
  await capture(admin, "c-event-detail");
  await admin.getByRole("button", { name: "닫기" }).click();
  await admin.getByRole("link", { name: "대기열 관제" }).click();

  await holiday.goto("/holiday/seollal");
  await holiday.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  await capture(holiday, "b-event-open");
  for (let index = 0; index < 6; index++) {
    assert.equal((await context.request.post(queuePath)).status(), 201);
  }
  const firstPosition = holiday.waitForResponse((response) =>
    new URL(response.url()).pathname.startsWith(queuePath + "/") && response.request().method() === "GET");
  await holiday.getByRole("button", { name: "줄 서기" }).click();
  await holiday.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  const initial = await (await firstPosition).json();
  assert.ok(initial.position >= 2, `Expected backlogged fixture, got position ${initial.position}`);
  await capture(holiday, "b-queue");
  await admin.waitForFunction(() => document.querySelector("canvas")?.textContent?.includes("이 브라우저의 대기·입장 표식 1개"));
  await capture(admin, "c-queue-with-self");

  await holiday.getByRole("heading", { name: "입장했어요" }).waitFor();
  await capture(holiday, "b-entered-login");
  const trial = holiday.waitForResponse((response) => new URL(response.url()).pathname === "/api/member/auth/trial");
  await holiday.getByRole("button", { name: /체험 계정으로 바로 시작/ }).click();
  assert.equal((await trial).status(), 201);
  await holiday.getByRole("heading", { name: "로그인했어요" }).waitFor();
  await capture(holiday, "b-signed-in");
  assert.ok(requests.some((path) => path.endsWith("/admission")));
  assert.ok(requests.every((path) => !path.includes("/trips")));
});
