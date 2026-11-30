import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { capture } from "./mock-browser.mjs";

const service = process.env.TOURIST_CONNECTED_URL;
const connectedTest = { timeout: 120_000, skip: !service && "Set TOURIST_CONNECTED_URL for the WireMock profile" };
const management = process.env.TOURIST_CONNECTED_MANAGEMENT_URL ?? "http://127.0.0.1:18086";
const provider = process.env.TOURIST_CONNECTED_PROVIDER_URL ?? "http://127.0.0.1:18087";
const charges = "/v1/payments/confirm";
const dateInSeoul = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const daysFromNow = (days) => dateInSeoul.format(Date.now() + days * 86_400_000);

async function post(url, body, expected) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body) });
  assert.equal(response.status, expected, url);
  return response.json();
}

function faults(body) { return post(management + "/actuator/lodgingfaults", body, 200); }
function mapping(body) { return post(provider + "/__admin/mappings", body, 201); }

async function waitForProjection(page, member, path, find, params) {
  const deadline = Date.now() + 15_000;
  while (true) {
    const response = await page.request.get("/api/cart/" + path, {
      params, headers: { Authorization: "Bearer " + member.accessToken },
    });
    if (response.status() !== 429) {
      assert.ok(response.ok(), path + " HTTP " + response.status());
      const result = (await response.json()).items.find(find);
      if (result) return result;
    }
    assert.ok(Date.now() < deadline, path + "에 예약 이벤트가 반영돼야 합니다");
    const retryAfter = Number(response.headers()["retry-after"]);
    await delay(retryAfter > 0 ? retryAfter * 1000 : 200);
  }
}

async function browser(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL: service, viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce", timezoneId: "Asia/Seoul" });
  const origin = new URL(service).origin;
  const requests = [];
  context.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && url.pathname.startsWith("/api/")) requests.push(response.status() + " " + url.pathname);
  });
  await provideMapTiles(context, { live: false });
  const page = await context.newPage();
  context.setDefaultTimeout(20_000);
  return { context, page, requests };
}

function responseFor(page, method, path, status, timeout) {
  return page.waitForResponse((response) =>
    response.request().method() === method && response.status() === status && path(new URL(response.url())), { timeout });
}

async function trial(page) {
  await page.goto("/cart");
  const signedIn = responseFor(page, "POST", (url) => url.pathname === "/api/member/auth/trial", 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const session = await (await signedIn).json();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  assert.match(session.member.id, /^[a-f\d-]{36}$/i);
  return session;
}

async function seaMap(page) {
  const response = await page.request.get("/api/tour/attractions", { params: { q: "해운대" } });
  assert.ok(response.ok());
  const { items } = await response.json();
  const beach = items.find(({ name }) => name.replaceAll(" ", "") === "해운대해수욕장");
  assert.ok(beach, "부산 표본 관광지 해운대해수욕장이 필요합니다");
  await page.goto("/?attractionId=" + beach.id);
  await page.locator(".map-attraction-toggle").filter({ hasText: beach.name }).waitFor();
  return beach;
}

async function roomFromMap(page, days, captureStages = false) {
  const beach = await seaMap(page);
  await page.getByRole("button", { name: "숙소 목록" }).click();
  const panel = page.getByRole("complementary", { name: /주변 숙소/ });
  const card = panel.locator(".map-stay-card").first();
  await card.waitFor();
  const detailRequest = responseFor(page, "GET", (url) => /^\/api\/lodging\/properties\/\d+$/.test(url.pathname)
    && url.searchParams.get("attractionId") === String(beach.id), 200);
  const [detailResponse] = await Promise.all([detailRequest, card.click()]);
  const detail = await detailResponse.json();
  assert.ok(Number.isInteger(detail.distanceMeters));
  const tabs = page.getByRole("tablist", { name: "숙소 상세" });
  await tabs.getByRole("tab", { name: "리뷰" }).click();
  await page.getByText("데모용 생성 리뷰는", { exact: false }).waitFor();
  await tabs.getByRole("tab", { name: "숙소 정보" }).click();
  const day = daysFromNow(days);
  const dates = responseFor(page, "GET", (url) => url.pathname === "/api/lodging/properties/" + detail.id
    && url.searchParams.get("checkIn") === day, 200);
  await page.getByRole("button", { name: /박$/ }).filter({ has: page.locator("svg.lucide-calendar-days") }).click();
  await page.locator(".map-date-fields").getByLabel("체크인", { exact: true }).fill(day);
  const selected = await (await dates).json();
  assert.ok(selected.rooms.length > 0);
  await page.getByRole("button", { name: "날짜 선택 닫기" }).click();
  const added = responseFor(page, "POST", (url) => url.pathname === "/api/cart/items", 201);
  await page.getByRole("button", { name: "일정에 담기" }).click();
  const item = await (await added).json();
  if (captureStages) await capture(page, "lodging-detail");
  await page.getByRole("link", { name: "장바구니 1개" }).click();
  await page.getByRole("article").filter({ hasText: item.title }).waitFor();
  return item;
}

async function startAndPrepare(page, item, captureStages = false) {
  const row = page.getByRole("article").filter({ hasText: item.title });
  await row.getByRole("button", { name: "예약하기" }).click();
  const room = page.getByRole("heading", { name: "객실 확정", exact: true });
  await room.waitFor();
  assert.equal(await room.evaluate((heading) => document.activeElement === heading), true);
  await page.reload();
  await room.waitFor();
  if (captureStages) await capture(page, "room-confirmation");
  const orderReady = responseFor(page, "POST", (url) => url.pathname.endsWith("/payment"), 200);
  await page.getByLabel("투숙자 이름").fill("테스트 손님");
  await page.getByRole("button", { name: "결제로 계속" }).click();
  const order = await (await orderReady).json();
  assert.equal(order.demo, undefined);
  await page.getByRole("button", { name: "테스트 결제창 열기" }).waitFor();
  return { order, path: new URL(page.url()).pathname };
}

function donePayment(order, paymentKey) {
  return { orderId: order.orderId, paymentKey, status: "DONE", totalAmount: order.amount, balanceAmount: order.amount };
}

async function approveMapping(payment) {
  await mapping({ request: { method: "POST", urlPath: charges,
    bodyPatterns: [{ equalToJson: JSON.stringify({ orderId: payment.orderId, paymentKey: payment.paymentKey, amount: payment.totalAmount }) }] },
  response: { status: 200, jsonBody: payment, headers: { "Content-Type": "application/json" } } });
}

function providerReturn(path, payment) {
  return path + "?" + new URLSearchParams({
    orderId: payment.orderId, paymentKey: payment.paymentKey, amount: String(payment.totalAmount),
  });
}

test("uses real room, cart and reservation APIs through the provider return, reload and refund", connectedTest, async (t) => {
  const { context, page, requests } = await browser(t);
  const member = await trial(page);
  const item = await roomFromMap(page, 10, true).catch((error) => {
    t.diagnostic([...new Set(requests)].join("\n"));
    throw error;
  });
  await capture(page, "cart");
  const { order, path } = await startAndPrepare(page, item, true);
  await capture(page, "payment");

  const returning = await context.newPage();
  await returning.goto(path + "?payment=failed&code=PAY_PROCESS_CANCELED");
  await returning.getByRole("alert").filter({ hasText: "결제 인증을 완료하지 못했어요" }).waitFor();
  await returning.getByRole("button", { name: "테스트 결제창 열기" }).and(returning.locator(":enabled")).waitFor();
  const payment = donePayment(order, "wiremock-" + randomUUID());
  await approveMapping(payment);
  const callback = responseFor(returning, "POST", (url) => url.pathname === "/api/lodging/payments/confirm", 200);
  await returning.goto(providerReturn(path, payment));
  const approved = await (await callback).json();
  assert.equal(approved.status, "CONFIRMED");
  await returning.getByRole("heading", { name: "예약 완료" }).waitFor();
  await returning.waitForURL((url) => !url.search);
  await returning.reload();
  await returning.getByRole("heading", { name: "예약 완료" }).waitFor();
  await capture(returning, "booking-complete");

  await waitForProjection(returning, member, "reservations",
    ({ id, status }) => id === approved.id && status === "CONFIRMED", { period: "UPCOMING" });
  await returning.getByRole("link", { name: "내 예약 보기" }).click();
  await returning.getByRole("heading", { name: item.title, exact: true }).waitFor();
  const quoteReady = responseFor(returning, "GET", (url) => url.pathname.endsWith("/cancellation-quote"), 200);
  await returning.getByRole("button", { name: "예약 취소", exact: true }).click();
  const quote = await (await quoteReady).json();
  assert.ok(quote.refundAmount > 0);
  const balanceAmount = payment.totalAmount - quote.refundAmount;
  await mapping({ request: { method: "POST", urlPath: "/v1/payments/" + payment.paymentKey + "/cancel",
    bodyPatterns: [{ matchesJsonPath: { expression: "$.cancelAmount", equalTo: String(quote.refundAmount) } }] },
    response: { status: 200, jsonBody: { ...payment, status: balanceAmount ? "PARTIAL_CANCELED" : "CANCELED",
      balanceAmount }, headers: { "Content-Type": "application/json" } } });
  const dialog = returning.getByRole("dialog", { name: "예약을 취소할까요?" });
  await dialog.getByText("예상 환불 금액", { exact: true }).last().waitFor();
  await capture(returning, "refund-quote");
  await dialog.getByRole("button", { name: "예약 취소 확정" }).click();
  const receipt = returning.getByRole("dialog", { name: "예약 취소 완료" });
  await receipt.getByText("₩" + quote.refundAmount.toLocaleString("ko-KR"), { exact: true }).last().waitFor();
  await capture(returning, "cancelled");
  await receipt.getByRole("link", { name: "장바구니" }).click();
  await returning.getByRole("heading", { name: "담은 일정이 없어요" }).waitFor();
  await capture(returning, "05-cart");
  await returning.goto("/reservations/" + approved.id);
  await waitForProjection(returning, member, "reservations",
    ({ id, status }) => id === approved.id && status === "CANCELLED", { period: "PAST" });
  const notice = await waitForProjection(returning, member, "notifications",
    ({ kind, reservationId }) => kind === "CANCELLED" && reservationId === approved.id);
  await returning.reload();
  await returning.getByRole("button", { name: /^알림/ }).click();
  const notified = returning.getByRole("region", { name: "알림 목록" })
    .getByRole("link", { name: /예약이 취소됐어요/ });
  const read = responseFor(returning, "PUT", (url) => url.pathname === "/api/cart/notifications/" + notice.id + "/read", 204);
  await notified.click();
  await read;
});

test("honors a real Retry-After and recovers a lost approval via lookup on the reloaded checkout", connectedTest, async (t) => {
  const { context, page } = await browser(t);
  const member = await trial(page);
  const item = await roomFromMap(page, 11);
  const { order, path } = await startAndPrepare(page, item);
  const payment = donePayment(order, "wiremock-" + randomUUID());
  await approveMapping(payment);
  await faults({ approvalDelaySeconds: 12, dropApprovalResponse: true });
  t.after(() => faults({ approvalDelaySeconds: 0, dropApprovalResponse: false }));

  const map = await context.newPage();
  await seaMap(map);
  await map.getByRole("button", { name: "숙소 목록" }).click();
  await map.getByText(/^숙소 \d+곳$/).waitFor();
  const hotels = map.getByRole("button", { name: "호텔", exact: true });
  await hotels.click({ trial: true });
  await page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const result = await send(...args);
      if (result.status === 503 && result.url.endsWith("/lodging/payments/confirm")) {
        return new Response("bad gateway", { status: 502 });
      }
      return result;
    };
  });
  const returned = responseFor(page, "POST", (url) => url.pathname === "/api/lodging/payments/confirm", 503, 35_000);
  await page.goto(providerReturn(path, payment));
  const deadline = Date.now() + 5000;
  while (true) {
    const entry = await map.request.get("/api" + path.replace("/checkout", "").replace("/reservations", "/lodging/reservations"), {
      headers: { Authorization: "Bearer " + member.accessToken },
    });
    if (entry.status() === 429) break;
    assert.ok(Date.now() < deadline, "승인 지연이 실제 요청 상한을 점유해야 합니다");
    await delay(100);
  }
  const limited = responseFor(map, "GET", (url) => url.pathname === "/api/lodging/properties"
    && url.searchParams.get("type") === "HOTEL", 429);
  const [rejected] = await Promise.all([limited, hotels.click()]);
  assert.equal(rejected.headers()["retry-after"], "2");
  await map.getByRole("timer", { name: "다시 시도까지 남은 시간" }).waitFor();
  await capture(map, "retry-after");
  assert.equal((await (await returned).json()).code, "PAYMENT_UNKNOWN");
  await map.getByText(/^숙소 \d+곳$/).waitFor();
  await page.getByRole("heading", { name: "결제 확인 중" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "결제 확인 중" }).waitFor();
  await capture(page, "payment-checking");

  await mapping({ request: { method: "GET", urlPath: "/v1/payments/orders/" + order.orderId },
    response: { status: 200, jsonBody: payment, headers: { "Content-Type": "application/json" } } });
  await page.getByRole("heading", { name: "예약 완료" }).waitFor({ timeout: 25_000 });
});

test("public lodging demo books and cancels a room with a test provider", {
  ...connectedTest, skip: connectedTest.skip || !process.env.TOURIST_LODGING_DEMO_TEST,
}, async (t) => {
  assert.equal(new URL(service).hostname, "127.0.0.1");
  assert.equal(new URL(provider).hostname, "127.0.0.1");
  const { context, page } = await browser(t);
  await page.goto("/");
  const demo = page.getByRole("link", { name: "숙소 예약 데모" });
  await demo.waitFor();
  const link = await demo.getAttribute("href");
  await demo.click();
  const title = "해운대 예약 데모 숙소";
  await page.getByRole("heading", { name: title }).waitFor();
  await page.getByText(/실제 숙박이 제공되지 않아요/).waitFor();
  await capture(page, "lodging-demo-entry");

  const fields = page.locator(".map-stay-detail-view .map-date-fields");
  assert.equal(await fields.getByLabel("체크인", { exact: true }).inputValue(), daysFromNow(1));
  const checkIn = daysFromNow(10);
  const checkOut = daysFromNow(11);
  await fields.getByLabel("체크인", { exact: true }).fill(checkIn);
  await fields.getByLabel("체크아웃", { exact: true }).fill(checkOut);
  await page.getByRole("button", { name: "날짜 선택 닫기" }).click();
  await page.getByLabel("객실", { exact: true }).selectOption({ label: "데모 스탠더드 더블" });
  await page.getByRole("button", { name: "일정에 담기" }).click();
  const signedIn = responseFor(page, "POST", (url) => url.pathname === "/api/member/auth/trial", 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const member = await (await signedIn).json();
  await page.getByRole("link", { name: "장바구니 1개" }).click();
  const item = { title };
  const { order, path } = await startAndPrepare(page, item);
  assert.equal(order.amount, 12_300);
  await capture(page, "lodging-demo-payment");

  const payment = donePayment(order, "wiremock-" + randomUUID());
  await approveMapping(payment);
  await context.route("https://js.tosspayments.com/v2/standard", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.TossPayments = (key) => ({ payment: () => ({ requestPayment: (options) => {
      if (key !== "test_ck_lodging_local" || options.amount.value !== 12300) throw new Error("wrong test checkout");
      const url = new URL(options.successUrl);
      url.search = ${JSON.stringify(new URL(providerReturn(path, payment), service).search)};
      location.assign(url);
    } }) });`,
  }));
  const callback = responseFor(page, "POST", (url) => url.pathname === "/api/lodging/payments/confirm", 200);
  await page.getByRole("button", { name: "테스트 결제창 열기" }).click();
  const approved = await (await callback).json();
  assert.equal(approved.status, "CONFIRMED");
  await page.getByRole("heading", { name: "예약 완료" }).waitFor();
  await capture(page, "lodging-demo-confirmed");
  await waitForProjection(page, member, "reservations",
    ({ id, status }) => id === approved.id && status === "CONFIRMED", { period: "UPCOMING" });
  await page.getByRole("link", { name: "내 예약 보기" }).click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
  await capture(page, "lodging-demo-history");

  const quoteReady = responseFor(page, "GET", (url) => url.pathname.endsWith("/cancellation-quote"), 200);
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  const quote = await (await quoteReady).json();
  assert.equal(quote.refundAmount, 12_000);
  await mapping({ request: { method: "POST", urlPath: "/v1/payments/" + payment.paymentKey + "/cancel" },
    response: { status: 200, jsonBody: { ...payment, status: "PARTIAL_CANCELED", balanceAmount: 300 },
      headers: { "Content-Type": "application/json" } } });
  await page.getByRole("button", { name: "예약 취소 확정" }).click();
  await page.getByRole("dialog", { name: "예약 취소 완료" }).waitFor();
  await waitForProjection(page, member, "reservations",
    ({ id, status }) => id === approved.id && status === "CANCELLED", { period: "PAST" });
  await page.goto(link);
  await page.getByRole("heading", { name: title }).waitFor();
});

const demoRaceApi = process.env.TOURIST_LODGING_DEMO_RACE_API;
test("demo stock allows four concurrent holds, reports sold out, and reopens after expiry", {
  skip: !demoRaceApi, timeout: 45_000,
}, async () => {
  assert.equal(new URL(demoRaceApi).hostname, "127.0.0.1");
  const lodgingId = "900000001";
  const dates = { checkIn: daysFromNow(20), checkOut: daysFromNow(22), guests: 1 };
  const available = async (selection = dates) => {
    const result = await fetch(demoRaceApi + "/lodging/properties/" + lodgingId + "?" + new URLSearchParams(selection));
    assert.equal(result.status, 200);
    return (await result.json()).rooms;
  };
  const [room] = await available();
  assert.equal(room.totalPrice, 24_600);
  const members = await Promise.all(Array.from({ length: 5 }, () =>
    post(demoRaceApi + "/member/auth/trial", {}, 201)));
  const reservations = await Promise.all(members.map(({ accessToken }) => fetch(demoRaceApi + "/lodging/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
    body: JSON.stringify({ lodgingId, roomId: room.id, ...dates }),
  })));
  assert.deepEqual(reservations.map(({ status }) => status).sort(), [201, 201, 201, 201, 409]);
  const rejected = await reservations.find(({ status }) => status === 409).json();
  assert.equal(rejected.code, "SOLD_OUT");
  assert.deepEqual(await available(), []);
  const nextDay = await available({ checkIn: dates.checkOut, checkOut: daysFromNow(23), guests: 1 });
  assert.equal(nextDay[0].id, room.id);
  const deadline = Date.now() + 30_000;
  while ((await available()).length === 0) {
    assert.ok(Date.now() < deadline, "Use a demo race server with hold-seconds=12 and hold-sweep-ms=1000");
    await delay(250);
  }
});

const demoStayPath = "/?view=stay-dates&lodgingId=900000001";
const demoLinkTest = {
  ...connectedTest, skip: connectedTest.skip || !process.env.TOURIST_LODGING_DEMO_TEST,
};

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test("demo detail keeps dates and guests on reload, copied links, login and back at " + viewport.width, demoLinkTest, async (t) => {
    assert.equal(new URL(service).hostname, "127.0.0.1");
    const { context, page } = await browser(t);
    await page.setViewportSize(viewport);
    const expected = { checkIn: daysFromNow(15), checkOut: daysFromNow(16), guests: 2 };
    const fields = (tab) => tab.locator(".map-stay-detail-view .map-date-fields");
    const detail = (tab) => tab.locator(".map-stay-detail-view");
    const inUrl = (key) => (url) => url.searchParams.get(key) === String(expected[key]);
    const assertSelection = async (tab) => {
      await detail(tab).getByRole("heading", { name: "해운대 예약 데모 숙소" }).waitFor();
      await detail(tab).getByLabel("인원", { exact: true }).filter({ hasText: "2명" }).waitFor();
      assert.equal(await fields(tab).getByLabel("체크인", { exact: true }).inputValue(), expected.checkIn);
      assert.equal(await fields(tab).getByLabel("체크아웃", { exact: true }).inputValue(), expected.checkOut);
      assert.equal(await detail(tab).getByLabel("인원", { exact: true }).textContent(), "2명");
      await detail(tab).locator(".map-purchase").getByText("₩12,300", { exact: true }).waitFor();
    };

    await page.goto(demoStayPath);
    await fields(page).getByLabel("체크인", { exact: true }).fill(expected.checkIn);
    await page.waitForURL(inUrl("checkIn"));
    await fields(page).getByLabel("체크아웃", { exact: true }).fill(expected.checkOut);
    await page.waitForURL(inUrl("checkOut"));
    await detail(page).getByRole("button", { name: "인원 늘리기" }).click();
    await page.waitForURL(inUrl("guests"));
    await assertSelection(page);
    await page.reload();
    await assertSelection(page);
    const selectionUrl = page.url();
    const query = new URL(selectionUrl).searchParams;
    for (const [key, value] of Object.entries(expected)) assert.equal(query.get(key), String(value));

    const copied = await context.newPage();
    await copied.setViewportSize(viewport);
    await copied.goto(selectionUrl);
    await assertSelection(copied);
    await copied.close();

    await detail(page).getByRole("button", { name: "날짜 선택 닫기" }).click();
    const add = responseFor(page, "POST", (url) => url.pathname === "/api/cart/items", 201);
    await detail(page).getByRole("button", { name: "일정에 담기" }).click();
    await page.getByRole("button", { name: /체험 계정으로/ }).click();
    const item = await (await add).json();
    assert.deepEqual(
      { checkIn: item.selection.checkIn, checkOut: item.selection.checkOut, guests: item.selection.guests },
      expected,
    );
    assert.equal(page.url(), selectionUrl);
    await page.getByRole("link", { name: "장바구니 1개" }).click();
    await page.getByRole("article").filter({ hasText: "해운대 예약 데모 숙소" })
      .getByText("₩12,300", { exact: true }).waitFor();
    await page.goBack();
    assert.equal(page.url(), selectionUrl);
    await assertSelection(page);
    await capture(page, "lodging-demo-dates-" + viewport.width);
    await page.getByRole("button", { name: "목록", exact: true }).click();
    await page.getByRole("link", { name: "숙소 예약 데모" }).click();
    await detail(page).getByRole("heading", { name: "해운대 예약 데모 숙소" }).waitFor({ timeout: 5000 });
  });
}

test("demo detail validates incomplete, impossible, reversed, stale and oversize date links", demoLinkTest, async (t) => {
  assert.equal(new URL(service).hostname, "127.0.0.1");
  const { page } = await browser(t);
  const invalid = [
    { checkIn: daysFromNow(15), guests: "NaN" },
    { checkIn: "2026-02-30", checkOut: daysFromNow(16), guests: "0" },
    { checkIn: daysFromNow(16), checkOut: daysFromNow(15), guests: "9" },
    { checkIn: daysFromNow(-2), checkOut: daysFromNow(1), guests: "2e0" },
    { checkIn: daysFromNow(1), checkOut: daysFromNow(32), guests: "Infinity" },
  ];
  for (const params of invalid) {
    const url = demoStayPath + "&" + new URLSearchParams(params);
    const ready = responseFor(page, "GET", (requested) =>
      requested.pathname === "/api/lodging/properties/900000001"
      && requested.searchParams.get("checkIn") === daysFromNow(1)
      && requested.searchParams.get("checkOut") === daysFromNow(3)
      && requested.searchParams.get("guests") === "1", 200, 10_000);
    await page.goto(url);
    await ready;
    const detail = page.locator(".map-stay-detail-view");
    await detail.locator(".map-purchase").getByText("₩24,600", { exact: true }).waitFor();
  }
});
