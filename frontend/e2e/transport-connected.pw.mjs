import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { capture } from "./mock-browser.mjs";

const service = process.env.TOURIST_CONNECTED_URL;
const provider = process.env.TOURIST_CONNECTED_PROVIDER_URL ?? "http://127.0.0.1:18367";
const postgresContainer = process.env.TOURIST_CONNECTED_POSTGRES_CONTAINER;
const management = process.env.TOURIST_CONNECTED_MANAGEMENT_URL ?? "http://127.0.0.1:18168";

function nextMonday() {
  const day = new Date();
  const seoul = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
  const date = new Date(seoul.format(day) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7 || 7));
  return date.toISOString().slice(0, 10);
}

function responseFor(page, method, path, status) {
  return page.waitForResponse((r) => r.request().method() === method
    && new URL(r.url()).pathname === path && r.status() === status);
}

async function mapping(request, path, body, payment) {
  const response = await request.post(provider + "/__admin/mappings", { data: {
    request: { method: "POST", urlPath: path, bodyPatterns: [body] },
    response: { status: 200, jsonBody: payment, headers: { "Content-Type": "application/json" } },
  } });
  assert.equal(response.status(), 201);
}

async function setConsumer(request, running) {
  const response = await request.post(management + "/actuator/reservationconsumer", { data: { running } });
  assert.equal(response.status(), 200);
  assert.equal((await response.json()).running, running);
}

async function waitForMember(page, token, path, predicate) {
  for (let i = 0; i < 50; i++) {
    const response = await page.request.get("/api/cart/" + path, { headers: { Authorization: "Bearer " + token } });
    if (response.ok()) {
      const body = await response.json();
      if (predicate(body)) return body;
    }
    await delay(300);
  }
  assert.fail("회원 API에 이벤트가 반영되지 않았습니다. " + path);
}

async function holdRailSeat(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    baseURL: service, viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", timezoneId: "Asia/Seoul",
  });
  await provideMapTiles(context, { live: false });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.clock.install();
  await page.goto("/cart");
  const login = responseFor(page, "POST", "/api/member/auth/trial", 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const { accessToken } = await (await login).json();
  await page.getByRole("heading", { name: "장바구니", exact: true }).waitFor();

  const stationId = async (name) => {
    const response = await page.request.get("/api/transport/stops", { params: { q: name, mode: "RAIL" } });
    assert.equal(response.status(), 200);
    const station = (await response.json()).items[0];
    assert.ok(station, name + " 표본 역이 필요합니다");
    return station.id;
  };
  const [from, to] = await Promise.all([stationId("서울역"), stationId("부산역")]);
  const date = nextMonday();
  const trips = await page.request.get("/api/transport/trips", { params: { from, to, date, passengers: 1 } });
  assert.equal(trips.status(), 200);
  const trip = (await trips.json()).items.find(({ vehicle, grades }) =>
    vehicle === "KTX" && grades.some(({ code, remaining }) => code === "STANDARD" && remaining > 0));
  assert.ok(trip, "서울에서 부산으로 가는 KTX 표본 운행편이 필요합니다");
  const cartPost = await page.request.post("/api/cart/items", {
    headers: { Authorization: "Bearer " + accessToken },
    data: { kind: "TRANSPORT", selection: { tripId: trip.id, grade: "STANDARD", date, passengers: 1 } },
  });
  assert.equal(cartPost.status(), 201);
  const item = await cartPost.json();
  await page.reload();

  const start = responseFor(page, "POST", "/api/cart/items/" + item.id + "/start", 200);
  await page.getByRole("article").filter({ hasText: item.title }).getByRole("button", { name: "예약하기" }).click();
  const { reservationId: id } = await (await start).json();
  assert.match(id, /^T-/);
  await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
  await page.getByRole("button", { name: /호차 .*선택 가능/ }).first().click();
  const held = responseFor(page, "PUT", "/api/transport/reservations/" + id + "/seats", 200);
  await page.getByRole("button", { name: "좌석 확정하고 결제하기" }).click();
  assert.equal((await (await held).json()).status, "PAYMENT_PENDING");
  await page.getByRole("heading", { name: "결제", exact: true }).waitFor();
  return { page, id, accessToken, item };
}

test("projects a real transport booking and catches up with the cancellation after a consumer restart",
  { skip: !service && "Set TOURIST_CONNECTED_URL", timeout: 110_000 }, async (t) => {
    const { page, id, accessToken, item } = await holdRailSeat(t);
    await capture(page, "transport-held");
    const checkout = new URL(page.url()).pathname;
    const ready = responseFor(page, "POST", "/api/transport/reservations/" + id + "/payment", 200);
    await page.getByRole("button", { name: "토스 결제창 열기" }).click();
    const { orderId, amount } = await (await ready).json();
    const paymentKey = "wiremock-transport-" + randomUUID();
    const payment = { orderId, paymentKey, status: "DONE", totalAmount: amount, balanceAmount: amount };
    await mapping(page.request, "/v1/payments/confirm", { equalToJson: JSON.stringify({ orderId, paymentKey, amount }) }, payment);
    const reservation = "reservations/" + id;
    const notices = (kind) => (body) => body.items.some((notice) => notice.reservationId === id && notice.kind === kind);
    await setConsumer(page.request, false);
    try {
      const approved = responseFor(page, "POST", "/api/transport/payments/confirm", 200);
      await page.goto(checkout + "?" + new URLSearchParams({ orderId, paymentKey, amount: String(amount) }));
      assert.equal((await (await approved).json()).status, "CONFIRMED");
      await page.getByRole("heading", { name: "예약 완료" }).waitFor();
      await page.getByRole("link", { name: "내 예약 보기" }).click();
      await page.getByText(/예약 내역을 반영하고 있어요/).waitFor();
      await capture(page, "transport-projection-pending");
      await page.clock.fastForward(31_000);
      await page.getByText("반영이 늦어지고 있어요. 잠시 뒤 다시 확인하거나 고객센터에 문의해 주세요.").waitFor();
      await capture(page, "transport-projection-delayed");
    } finally {
      await setConsumer(page.request, true);
    }
    await waitForMember(page, accessToken, reservation, (body) => body.status === "CONFIRMED");
    await waitForMember(page, accessToken, "notifications", notices("PAYMENT"));
    const refreshed = responseFor(page, "GET", "/api/cart/" + reservation, 200);
    await page.clock.fastForward(60_000);
    await refreshed;
    await page.getByRole("heading", { name: item.title, exact: true }).waitFor();
    await capture(page, "transport-confirmed");

    await setConsumer(page.request, false);
    try {
      const quoted = responseFor(page, "GET", "/api/cart/" + reservation + "/cancellation-quote", 200);
      await page.getByRole("button", { name: "예약 취소", exact: true }).click();
      const { refundAmount } = await (await quoted).json();
      assert.equal(refundAmount, amount);
      await mapping(page.request, "/v1/payments/" + paymentKey + "/cancel",
        { matchesJsonPath: { expression: "$.cancelAmount", equalTo: String(refundAmount) } },
        { ...payment, status: "CANCELED", balanceAmount: 0 });
      const cancelled = responseFor(page, "POST", "/api/cart/" + reservation + "/cancellation", 200);
      await page.getByRole("dialog", { name: "예약을 취소할까요?" })
        .getByRole("button", { name: "예약 취소 확정" }).click();
      const outcome = await (await cancelled).json();
      assert.equal(outcome.reservation.status, "CANCELLED");
      const receipt = page.getByRole("dialog", { name: "예약 취소 완료" });
      await receipt.waitFor();
      assert.equal(await receipt.getByRole("link", { name: "홈으로" }).getAttribute("href"), "/");
      assert.equal(await receipt.getByRole("link", { name: "장바구니" }).getAttribute("href"), "/cart");
      await capture(page, "transport-cancellation-receipt");
      await receipt.getByRole("link", { name: "교통편 다시 검색하기" }).click();
      await page.waitForURL((url) => url.pathname === "/" && url.searchParams.get("routeId") === item.routeId);
      const panel = page.getByRole("complementary", { name: /가는 교통편/ });
      await panel.waitFor();
      assert.equal(await panel.getByLabel("출발 날짜").inputValue(), outcome.reservation.selection.date);
      await capture(page, "transport-cancellation-search");

      const memberDetail = await page.request.get("/api/cart/" + reservation,
        { headers: { Authorization: "Bearer " + accessToken } });
      assert.equal((await memberDetail.json()).status, "CONFIRMED");
      await page.goto("/" + reservation);
      await page.getByRole("button", { name: "예약 취소", exact: true }).waitFor();
      await capture(page, "transport-consumer-stopped");
    } finally {
      await setConsumer(page.request, true);
    }
    await waitForMember(page, accessToken, reservation, (body) => body.status === "CANCELLED");
    const feed = await waitForMember(page, accessToken, "notifications", notices("CANCELLED"));
    assert.deepEqual(feed.items.filter((notice) => notice.reservationId === id).map(({ kind }) => kind),
      ["CANCELLED", "PAYMENT"]);
    await page.reload();
    await page.getByRole("heading", { name: item.title, exact: true }).waitFor();
    await page.getByRole("button", { name: /^알림/ }).click();
    await page.getByRole("region", { name: "알림 목록" }).getByRole("link", { name: /예약이 취소됐어요/ }).waitFor();
    await capture(page, "transport-cancelled-notice");
  });

test("opens the expired hold notification and finds the original route again",
  { skip: (!service || !postgresContainer) && "Set the connected URL and the disposable PostgreSQL container", timeout: 70_000 },
  async (t) => {
    const { page, id, accessToken, item } = await holdRailSeat(t);
    await capture(page, "transport-expiry-before");
    execFileSync("docker", ["exec", "-i", postgresContainer, "psql", "-X", "-v", "ON_ERROR_STOP=1",
      "-v", "reservation_id=" + id, "-U", "postgres", "-d", "tourist"], {
      input: "UPDATE transport.reservation SET hold_expires_at = now() - interval '1 second' WHERE id = :'reservation_id';\n",
      timeout: 10_000,
    });
    await page.reload();
    await page.getByRole("heading", { name: "홀드 만료" }).waitFor();
    await waitForMember(page, accessToken, "notifications",
      (body) => body.items.some((notice) => notice.reservationId === id && notice.kind === "EXPIRED"));
    await page.reload();
    await page.getByRole("button", { name: /^알림.*읽지 않음/ }).click();
    await page.getByRole("region", { name: "알림 목록" })
      .getByRole("link", { name: /좌석 예약 시간이 지났어요/ }).click();
    await page.getByRole("heading", { name: item.title, exact: true }).waitFor();
    await page.getByText("만료", { exact: true }).waitFor();
    await capture(page, "transport-expiry-notice-detail");
    await page.getByRole("link", { name: "다시 찾기" }).click();
    await page.waitForURL((url) => url.pathname === "/" && url.searchParams.get("routeId") === item.routeId);
    await page.getByText("철도·도로망 기준 경로", { exact: true }).waitFor();
    await capture(page, "transport-expiry-find-route");
  });
