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
  timeout: 90_000, skip: !eventId && "Set TOURIST_E2E_HOLIDAY_EVENT to an open seeded event",
}, async (t) => {
  process.env.VITE_USE_MOCK = "false";
  process.env.VITE_HOLIDAY_BOOKING = "true";
  const adminToken = process.env.TOURIST_QUEUE_LOCAL_ADMIN_TOKEN;
  assert.ok(adminToken);
  const provider = await localProvider(Number(process.env.TOURIST_E2E_HOLIDAY_TOSS_PORT ?? 19086));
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
    const vehicle = page.getByRole("button", { name: /좌석 보기/ }).first();
    await vehicle.click();
    await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
    return { ticket, headers };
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

  const initial = await enter(true);
  const oldHold = await holdSeat();
  await capture(page, "task6-held-before-refresh");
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
  const prepare = await context.request.post(root, { headers });
  assert.equal(prepare.status(), 200, await prepare.text());
  const order = await prepare.json();
  const approval = { orderId: order.orderId, amount: order.amount, paymentKey: `local-${newHold.id}` };
  for (let attempt = 0; attempt < 2; attempt++) {
    const confirm = await context.request.post(root + "/confirm", { headers, data: approval });
    assert.equal(confirm.status(), 200, await confirm.text());
    assert.deepEqual(await confirm.json(), { id: newHold.id, status: "CONFIRMED" });
  }
  assert.equal(provider.approvals.length, 1);
  assert.deepEqual(provider.approvals[0], approval);
  const inventory = await context.request.get(`/api/transport/trips/${newHold.tripId}/seats`);
  assert.equal(inventory.status(), 200);
  const statuses = new Map((await inventory.json()).states.map((seat) => [seat.seatNumber, seat.status]));
  assert.equal(statuses.get(oldHold.seats[0].seatId), "held");
  assert.equal(statuses.get(newHold.seats[0].seatId), "sold");
  const afterPayment = await waitForSlots(2);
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

async function localProvider(port) {
  const approvals = [];
  const server = httpServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/payments/confirm") {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const approval = JSON.parse(Buffer.concat(chunks).toString());
    approvals.push(approval);
    const { orderId, paymentKey, amount } = approval;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ orderId, paymentKey, status: "DONE", totalAmount: amount, balanceAmount: amount }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, approvals };
}
