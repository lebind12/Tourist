import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer as httpServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { capture } from "./mock-browser.mjs";

const eventId = process.env.TOURIST_E2E_HOLIDAY_EVENT;
const eventPath = `/api/holiday/events/${eventId}`;
const observe = (page, method, predicate) => page.waitForResponse((response) =>
  response.request().method() === method && predicate(new URL(response.url()).pathname));

test("live seats preserve the old hold across refresh and paid seats return queue capacity", {
  timeout: 130_000, skip: !eventId && "Set TOURIST_E2E_HOLIDAY_EVENT to an open seeded event",
}, async (t) => {
  process.env.VITE_USE_MOCK = "false";
  process.env.VITE_TOSS_CLIENT_KEY = "test_ck_local_e2e";
  const adminToken = process.env.TOURIST_QUEUE_LOCAL_ADMIN_TOKEN;
  assert.ok(adminToken);
  const failure = process.env.TOURIST_E2E_HOLIDAY_APPROVAL_FAILURE;
  const declined = failure === "decline-pending" || failure === "decline-confirming";
  const upgrading = failure?.startsWith("upgrade-");
  const recordedDecline = declined || failure?.endsWith("-recorded");
  const provider = await localProvider(Number(process.env.TOURIST_E2E_HOLIDAY_TOSS_PORT ?? 19086), failure);
  t.after(() => provider.server.close());
  const cacheDir = await mkdtemp(join(tmpdir(), "tourist-t08-vite-"));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const server = await createServer({
    cacheDir,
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
  });
  await context.route("https://js.tosspayments.com/v2/standard", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `window.TossPayments = () => ({ payment: () => ({ requestPayment: (order) => {
      const url = new URL(order.successUrl);
      url.searchParams.set("orderId", order.orderId);
      url.searchParams.set("amount", order.amount.value);
      const key = "local-" + order.orderId.replace(/^transport-/, "");
      const opened = sessionStorage.getItem(key);
      sessionStorage.setItem(key, "1");
      url.searchParams.set("paymentKey", opened ? key + "-next" : key);
      location.assign(url);
    } }) });`,
  }));
  const page = await context.newPage();
  page.on("pageerror", (failure) => console.error(failure.message));
  const eventResponse = observe(page, "GET", (path) => path === eventPath);
  const seats = page.getByRole("button", { name: /1호차 1[AB] .*선택 가능/ });
  await page.goto(`/holiday/${eventId}`);
  const event = await eventResponse;
  assert.equal(event.status(), 200, await event.text());

  async function enter(first) {
    const join = observe(page, "POST", (path) => path === eventPath + "/queue-tickets");
    const trips = observe(page, "GET", (path) => path === eventPath + "/trips");
    await page.getByRole("button", { name: "줄 서기" }).click();
    const ticket = await (await join).json();
    if (first) {
      await page.getByRole("button", { name: /체험 계정으로 바로 시작/ }).click();
    }
    const listing = await trips;
    assert.equal(listing.status(), 200);
    const headers = await listing.request().allHeaders();
    const vehicles = (await listing.json()).items;
    const vehicle = page.getByRole("button", { name: /좌석 보기/ }).first();
    await vehicle.click();
    await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
    return { ticket, headers, vehicles };
  }

  async function holdSeat() {
    const pending = observe(page, "PUT", (path) => path.endsWith("/hold"));
    await seats.first().click();
    const response = await pending;
    assert.equal(response.status(), 200);
    const hold = await response.json();
    return hold;
  }

  const monitor = async () => {
    const response = await context.request.get("/api/admin/queue", { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(response.status(), 200);
    return response.json();
  };

  async function waitForSlots(expected) {
    const deadline = Date.now() + 12000;
    let snapshot = await monitor();
    while (snapshot.remainingSeats !== expected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      snapshot = await monitor();
    }
    assert.equal(snapshot.remainingSeats, expected);
    return snapshot;
  }

  const admin = await context.newPage();
  await admin.goto("/admin/queue");
  await admin.getByRole("button", { name: "로그인", exact: true }).click();
  await admin.getByRole("heading", { name: "대기열 관제" }).waitFor();
  await admin.getByRole("link", { name: "행사 관리" }).click();
  await admin.getByText(eventId, { exact: true }).waitFor();
  const eventRow = admin.getByRole("row").filter({ has: admin.getByText(eventId, { exact: true }) });
  await eventRow.getByRole("button", { name: /상세 보기/ }).click();
  assert.ok(await admin.getByRole("button", { name: "행사 삭제" }).isDisabled());
  await capture(admin, "task7-event-detail");
  await admin.getByRole("button", { name: "닫기" }).click();
  await admin.getByRole("link", { name: "대기열 관제" }).click();

  const initial = await enter(true);
  const oldHold = await holdSeat();
  await admin.waitForFunction(() => document.querySelector("canvas")?.textContent?.includes("이 브라우저의 대기·입장 표식 1개"));
  await capture(admin, "task7-queue-own-dot");
  await capture(page, "task7-held-before-refresh");
  await page.reload();
  let beforeTakeover;
  await page.route(`**${eventPath}/trips`, async (route) => {
    beforeTakeover = await monitor();
    await route.continue();
  }, { times: 1 });
  const renewed = await enter(false);
  assert.equal(beforeTakeover?.remainingSeats, 0);
  const afterTakeover = await waitForSlots(1);
  assert.notEqual(initial.ticket.id, renewed.ticket.id);
  assert.equal(subject(initial.headers.authorization), subject(renewed.headers.authorization));
  assert.notEqual(initial.headers["x-holiday-window"], renewed.headers["x-holiday-window"]);
  await page.getByRole("button", { name: /1호차 1A .*다른 사람이 잡음/ }).waitFor();

  const lateOldHold = await context.request.get(`${eventPath}/trips/${oldHold.tripId}/seats`, {
    headers: accessHeaders(initial.headers),
  });
  assert.equal(lateOldHold.status(), 410);
  const newHold = await holdSeat();
  assert.notEqual(oldHold.id, newHold.id);
  await capture(page, "task6-held-after-refresh");

  const root = `${eventPath}/trips/${newHold.tripId}/hold/${newHold.id}/payment`;
  const headers = accessHeaders(renewed.headers);
  const detailPath = `/api/transport/reservations/${newHold.id}`;
  const observedDetail = failure && observe(page, "GET", (path) => path === detailPath);
  if (upgrading) {
    if (recordedDecline) {
      const prepared = await context.request.post(root, { headers });
      assert.equal(prepared.status(), 200);
      const order = await prepared.json();
      const prior = await context.request.post(root + "/confirm", {
        headers, data: { orderId: order.orderId, amount: order.amount, paymentKey: `local-${newHold.id}` },
      });
      assert.equal(prior.status(), 409);
      assert.equal((await prior.json()).code, "PAYMENT_DECLINED");
    }
    await page.addInitScript(({ eventId, holdId, hasKey, phase, fastClock }) => {
      if (!location.pathname.endsWith("/payment-return")) return;
      if (fastClock) {
        const deviceNow = Date.now;
        Date.now = () => deviceNow() + 300_000;
      }
      if (sessionStorage.getItem("legacy-checkout-seeded")) return;
      const key = `tourist-holiday-payment:${eventId}:${holdId}`;
      const checkout = JSON.parse(sessionStorage.getItem(key));
      sessionStorage.setItem(key, JSON.stringify({ ...checkout, phase,
        paymentKey: hasKey ? `local-${holdId}` : undefined }));
      sessionStorage.setItem("legacy-checkout-seeded", "1");
    }, { eventId, holdId: newHold.id, hasKey: failure !== "upgrade-keyless",
      phase: failure.startsWith("upgrade-submitted-") ? "submitted" : "checking",
      fastClock: failure === "upgrade-submitted-recorded" });
  }
  const requests = [];
  let firstApproval;
  if (failure) {
    await page.route(`**${root}/confirm`, async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1 && !upgrading) {
        if (failure === "decline-confirming") {
          firstApproval = route.fetch();
          await provider.declineStarted;
        } else if (failure !== "before-request") {
          const response = await route.fetch();
          assert.equal(response.status(), declined ? 409 : 200, await response.text());
          assert.equal(provider.approvals.length, 1);
        } else assert.equal(provider.approvals.length, 0);
        await route.abort("connectionreset");
      } else await route.continue();
    });
  }
  const prepare = observe(page, "POST", (path) => path === root);
  const confirmed = !declined && !upgrading && failure !== "after-response" && observe(page, "POST", (path) => path === root + "/confirm");
  await page.getByRole("button", { name: "결제하기" }).click();
  const prepared = await prepare;
  assert.equal(prepared.status(), 200, await prepared.text());
  const order = await prepared.json();
  let approval = { orderId: order.orderId, amount: order.amount, paymentKey: `local-${newHold.id}` };
  if (observedDetail) {
    const recovered = await observedDetail;
    assert.equal(recovered.status(), 200, await recovered.text());
    const initialStatus = failure === "decline-confirming" ? "CONFIRMING"
      : failure === "after-response" ? "CONFIRMED" : "PAYMENT_PENDING";
    assert.equal((await recovered.json()).status, initialStatus);
    if (firstApproval) {
      const blocked = await context.request.post(root, { headers });
      provider.finishDecline();
      assert.equal(blocked.status(), 409);
      assert.equal((await blocked.json()).code, "PAYMENT_NOT_AVAILABLE");
      const response = await firstApproval;
      assert.equal(response.status(), 409, await response.text());
    }
  }
  if (declined || upgrading) {
    const recoveryTitle = recordedDecline ? "결제가 거절됐어요" : "이전 결제 결과를 확인하지 못했어요";
    await page.getByRole("heading", { name: recoveryTitle }).waitFor();
    const decision = await context.request.get(detailPath, {
      headers: { ...headers, "X-Transport-Payment-Key": approval.paymentKey },
    });
    assert.equal(decision.status(), 200, await decision.text());
    assert.equal((await decision.json()).status, "PAYMENT_PENDING");
    assert.equal(decision.headers()["x-transport-payment-result"], recordedDecline ? "PAYMENT_DECLINED" : undefined);
    if (recordedDecline) {
      const replay = await context.request.post(root + "/confirm", { headers, data: approval });
      assert.equal(replay.status(), 409, await replay.text());
      assert.equal((await replay.json()).code, "PAYMENT_DECLINED");
    }
    assert.deepEqual(requests, upgrading ? [] : [approval]);
    assert.deepEqual(provider.approvals, recordedDecline ? [approval] : []);
    await page.reload();
    await page.getByRole("heading", { name: recoveryTitle }).waitFor();
    assert.equal(requests.length, upgrading ? 0 : 1);
    const replacement = observe(page, "POST", (path) => path === root);
    await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).click();
    const reopened = await replacement;
    assert.equal(reopened.status(), 200);
    approval = { ...approval, paymentKey: approval.paymentKey + "-next" };
    console.log(JSON.stringify({ failure, recoveryTitle, hold: "PAYMENT_PENDING", oldKeyProviderCalls: recordedDecline ? 1 : 0 }));
  }
  if (confirmed) {
    const confirmation = await confirmed;
    assert.equal(confirmation.status(), 200, await confirmation.text());
  }
  await page.getByRole("heading", { name: "명절 예매가 완료됐어요" }).waitFor();
  const detail = await context.request.get(detailPath, { headers });
  assert.equal(detail.status(), 200, await detail.text());
  const reservation = await detail.json();
  assert.equal(reservation.status, "CONFIRMED");
  assert.equal(reservation.amount, order.amount);
  if (failure) {
    if (!declined) assert.deepEqual(requests, failure === "before-request" ? [approval, approval] : [approval]);
    else assert.deepEqual(requests.slice(1), [approval]);
    console.log(JSON.stringify({ failure, reservation: reservation.status, approvalRequests: requests.length, providerApprovals: provider.approvals.length }));
  }
  await capture(page, "task7-payment-confirmed");
  await page.reload();
  await page.getByRole("heading", { name: "명절 예매가 완료됐어요" }).waitFor();
  const retry = await context.request.post(root + "/confirm", { headers, data: approval });
  assert.equal(retry.status(), 200, await retry.text());
  assert.deepEqual(await retry.json(), { id: newHold.id, status: "CONFIRMED" });
  assert.equal(provider.approvals.length, recordedDecline ? 2 : 1);
  assert.deepEqual(provider.approvals.at(-1), approval);
  const inventory = await context.request.get(`/api/transport/trips/${newHold.tripId}/seats`);
  assert.equal(inventory.status(), 200);
  const statuses = new Map((await inventory.json()).states.map((seat) => [seat.seatNumber, seat.status]));
  assert.equal(statuses.get(oldHold.seats[0].seatId), "held");
  assert.equal(statuses.get(newHold.seats[0].seatId), "sold");
  const afterPayment = await waitForSlots(2);
  if (process.env.TOURIST_E2E_HOLIDAY_EXTENDED === "true") {
    await admin.waitForFunction(() => /결제 완료 [1-9][0-9]*명/.test(document.querySelector("canvas")?.textContent ?? ""));
    await capture(admin, "task7-queue-after-payment");

    const bookedTrip = renewed.vehicles.find(({ id }) => id === newHold.tripId);
    const date = bookedTrip.departureAt.slice(0, 10);
    const { TOURIST_E2E_HOLIDAY_FROM: from, TOURIST_E2E_HOLIDAY_TO: to } = process.env;
    if (from && to) {
      const search = await context.request.get("/api/transport/trips", { params: { from, to, date, passengers: 1 } });
      assert.equal(search.status(), 200, await search.text());
      const exclusive = (await search.json()).items.find(({ id }) => id === newHold.tripId);
      assert.equal(exclusive?.holidayEventId, eventId);
    }
    const regular = await context.request.post("/api/cart/items", {
      headers: { Authorization: headers.Authorization },
      data: { kind: "TRANSPORT", selection: {
        tripId: newHold.tripId, grade: "STANDARD", date, passengers: 1,
      } },
    });
    const item = await regular.json();
    if (regular.status() === 201) {
      const start = await context.request.post(`/api/cart/items/${item.id}/start`, { headers: { Authorization: headers.Authorization } });
      assert.equal(start.status(), 409, await start.text());
      assert.equal((await start.json()).code, "HOLIDAY_ONLY");
    } else {
      assert.equal(regular.status(), 409, JSON.stringify(item));
      assert.equal(item.code, "HOLIDAY_ONLY");
    }

    await page.goto(`/holiday/${eventId}`);
    const newEntry = await enter(false);
    const secondTrip = newEntry.vehicles.find(({ id }) => id !== newHold.tripId);
    assert.ok(secondTrip, "Extended fixture needs a second trip");
    const otherWindow = await context.newPage();
    await otherWindow.goto(`/holiday/${eventId}`);
    await otherWindow.getByRole("button", { name: "줄 서기" }).click();
    await otherWindow.getByRole("heading", { name: "이 입장권은 다른 창에서 쓰고 있어요" }).waitFor({ timeout: 25_000 });
    await capture(otherWindow, "task7-other-window");

    const pending = await context.request.put(`${eventPath}/trips/${secondTrip.id}/hold`, {
      headers: accessHeaders(newEntry.headers),
      data: { seats: ["1A", "1B"].map((seatId) => ({ coach: 1, seatId })) },
    });
    assert.equal(pending.status(), 200, await pending.text());
    const firstTripHold = `${eventPath}/trips/${newHold.tripId}/hold`;
    const requestAnother = () => context.request.put(firstTripHold, {
      headers: accessHeaders(newEntry.headers), data: { seats: [{ coach: 1, seatId: "1C" }] },
    });
    const overLimit = await requestAnother();
    assert.equal(overLimit.status(), 409, await overLimit.text());
    assert.equal((await overLimit.json()).code, "SEAT_LIMIT_EXCEEDED");

    const reservations = await context.newPage();
    await reservations.goto("/reservations");
    const paid = reservations.getByRole("article").filter({ hasText: newHold.id });
    await paid.getByRole("link", { name: /상세 보기/ }).click();
    await reservations.getByRole("button", { name: "예약 취소", exact: true }).click();
    await reservations.getByRole("button", { name: "예약 취소 확정" }).click();
    await reservations.getByText(/예약을 취소했어요/).waitFor();
    await capture(reservations, "task7-paid-reservation-cancelled");
    const rebooked = await requestAnother();
    assert.equal(rebooked.status(), 200, await rebooked.text());
    console.log("Normal transport rejected; same member's second window blocked; fifth seat rejected before refund and available after refund.");
  }
  assert.equal(afterPayment.expiredAdmissions, beforeTakeover.expiredAdmissions);
  console.log(JSON.stringify({ oldHold, confirmed: newHold.id, queueSlots:
    [beforeTakeover.remainingSeats, afterTakeover.remainingSeats, afterPayment.remainingSeats] }));
});

function accessHeaders(headers) {
  return {
    Authorization: headers.authorization,
    "X-Holiday-Admission": headers["x-holiday-admission"],
    "X-Holiday-Window": headers["x-holiday-window"],
  };
}

function subject(bearer) {
  return JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()).sub;
}

async function localProvider(port, failure) {
  const approvals = [];
  const decline = ["decline-pending", "decline-confirming"].includes(failure) || failure?.endsWith("-recorded");
  const { promise: declineStarted, resolve: startDecline } = Promise.withResolvers();
  const { promise: declineReleased, resolve: finishDecline } = Promise.withResolvers();
  const server = httpServer(async (request, response) => {
    const cancellationKey = request.url?.match(/^\/v1\/payments\/([^/]+)\/cancel$/)?.[1];
    const original = approvals.find(({ paymentKey }) => paymentKey === cancellationKey);
    if (request.method === "POST" && original) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ orderId: original.orderId, paymentKey: original.paymentKey, status: "CANCELED",
        totalAmount: original.amount, balanceAmount: 0 }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/payments/confirm") {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const approval = JSON.parse(Buffer.concat(chunks).toString());
    approvals.push(approval);
    const { orderId, paymentKey, amount } = approval;
    if (decline && !paymentKey.endsWith("-next")) {
      startDecline();
      if (failure === "decline-confirming") await declineReleased;
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ code: "REJECT_CARD_PAYMENT" }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ orderId, paymentKey, status: "DONE", totalAmount: amount, balanceAmount: amount }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, approvals, declineStarted, finishDecline };
}
