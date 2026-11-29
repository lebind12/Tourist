import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const [origin, captureDir, event = "t08-task7-approval"] = process.argv.slice(2);
assert.ok(origin && captureDir,
  "Usage: node frontend/e2e/t08-t09-shared-queue.pw.mjs <admin origin> <capture directory> [event ID]");
const adminOrigin = new URL(origin).origin;
const encodedEvent = encodeURIComponent(event);
const eventPath = `/api/holiday/events/${encodedEvent}`;
const traffic = "/api/admin/traffic/runs";
const tickets = eventPath + "/queue-tickets";
const responseAt = (page, method, predicate) => page.waitForResponse((response) =>
  response.request().method() === method && predicate(new URL(response.url()).pathname));
const screenshot = (page, name) => page.screenshot({ path: join(captureDir, name) });
await mkdir(captureDir, { recursive: true });
const browser = await chromium.launch();
const timers = new AbortController();
let stopOwnedRun;

async function checkPassenger(openAfter, waitUntil, elapsed, monitor, savedAdmin) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  try {
    await context.addInitScript(({ origin, saved }) => {
      if (location.origin === origin) sessionStorage.setItem("tourist-admin-session", saved);
    }, { origin: adminOrigin, saved: savedAdmin });
    const launcher = await context.newPage();
    await launcher.goto(adminOrigin + "/admin/traffic");
    const openHoliday = launcher.getByRole("link", { name: "명절 예매 열기" });
    await openHoliday.waitFor();
    await waitUntil(openAfter);
    const openedAt = elapsed();
    const [page, firstEvent] = await Promise.all([
      context.waitForEvent("page"),
      context.waitForEvent("response", (response) =>
        response.request().method() === "GET" && /^\/api\/holiday\/events\/[^/]+$/.test(new URL(response.url()).pathname)),
      openHoliday.click(),
    ]);
    assert.ok(firstEvent.request().frame().page() === page, "the first event request belongs to the opened passenger tab");
    assert.equal(new URL(firstEvent.url()).pathname, eventPath);
    assert.equal(firstEvent.status(), 200);
    assert.equal((await firstEvent.json()).id, event);
    assert.equal(new URL(page.url()).pathname, `/holiday/${encodedEvent}`);
    const positions = [];
    page.on("response", async (response) => {
      const path = new URL(response.url()).pathname;
      if (response.ok() && response.request().method() === "GET" && path.startsWith(tickets + "/")) {
        const value = await response.json();
        positions.push(value.position);
      }
    });
    const admitted = responseAt(page, "POST", (path) => path.startsWith(tickets + "/") && path.endsWith("/admission"))
      .then((response) => ({ status: response.status(), time: elapsed() }));
    void admitted.catch(() => {});
    const join = page.getByRole("button", { name: "줄 서기" });
    await join.waitFor();
    const joinedAt = elapsed();
    const [joined, first] = await Promise.all([
      responseAt(page, "POST", (path) => path === tickets),
      responseAt(page, "GET", (path) => path.startsWith(tickets + "/")),
      join.click(),
    ]);
    assert.equal(joined.status(), 201);
    assert.equal(first.status(), 200);
    const initial = (await first.json()).position;
    assert.ok(initial > 1, `passenger opening at ${openAfter}s must have people ahead`);
    const fingerprint = createHash("sha256").update((await joined.json()).id).digest("hex");
    const shared = await monitor();
    assert.ok(shared.waiting.actual >= 1);
    assert.ok(shared.waiting.simulated > 0);
    assert.ok(shared.flows.some((flow) => flow.id === fingerprint && flow.actor === "ACTUAL"));
    await screenshot(page, `passenger-waiting-${openAfter}s.png`);
    const captureFinishedAt = elapsed();

    const admission = await admitted;
    assert.equal(admission.status, 200);
    const waitSeconds = admission.time - joinedAt;
    assert.ok(waitSeconds <= 30, `passenger waited ${waitSeconds.toFixed(1)}s`);
    assert.ok(positions.some((position) => position > 0 && position < initial) && positions.includes(0),
      `passenger must see an intermediate smaller position and 0: ${positions.join(", ")}`);
    const [trips] = await Promise.all([
      responseAt(page, "GET", (path) => path === eventPath + "/trips"),
      page.getByRole("button", { name: /체험 계정으로 바로 시작/ }).click(),
    ]);
    assert.equal(trips.status(), 200);
    const count = (await trips.json()).items.length;
    assert.ok(count > 0);
    const [seats] = await Promise.all([
      responseAt(page, "GET", (path) => path.startsWith(eventPath + "/trips/") && path.endsWith("/seats")),
      page.getByRole("button", { name: /좌석 보기/ }).first().click(),
    ]);
    assert.equal(seats.status(), 200);
    await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
    await screenshot(page, `real-seats-${openAfter}s.png`);
    console.log(JSON.stringify({
      passengerOpenedAt: +openedAt.toFixed(2), firstEventPath: eventPath, joinedAt: +joinedAt.toFixed(2),
      admissionAt: +admission.time.toFixed(2), captureFinishedAt: +captureFinishedAt.toFixed(2),
      waitSeconds: +waitSeconds.toFixed(2), initial, positions,
      monitored: shared.waiting, sameActualFlow: true, trips: count,
      http: { event: 200, join: 201, position: 200, monitor: 200, admit: 200, trips: 200, seats: 200 },
    }));
  } finally {
    await context.close();
  }
}

try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await context.newPage();
  await admin.goto(adminOrigin + "/admin/traffic");
  const [login, current] = await Promise.all([
    responseAt(admin, "POST", (path) => path === "/api/admin/auth/login"),
    responseAt(admin, "GET", (path) => path === traffic + "/current"),
    admin.getByRole("button", { name: "로그인", exact: true }).click(),
  ]);
  assert.equal(login.status(), 200);
  assert.equal(current.status(), 200);
  const session = await login.json();
  const savedAdmin = JSON.stringify({ session, expiresAt: Date.now() + session.expiresIn * 1000 });
  const auth = (await current.request().allHeaders()).authorization;
  const monitor = async () => {
    const result = await context.request.get(adminOrigin + "/api/admin/queue", { headers: { Authorization: auth } });
    assert.equal(result.status(), 200);
    return result.json();
  };
  assert.equal((await monitor()).waiting.simulated, 0);
  const busy = admin.getByRole("radio", { name: /혼잡/ });
  assert.ok(await busy.isChecked(), "the demo build should select BUSY before the user presses Start");
  const [start] = await Promise.all([
    responseAt(admin, "POST", (path) => path === traffic),
    admin.getByRole("button", { name: "실행", exact: true }).click(),
  ]);
  assert.equal(start.status(), 201);
  const run = await start.json();
  assert.ok(typeof run.id === "string" && run.id);
  const runUrl = adminOrigin + traffic + "/" + encodeURIComponent(run.id);
  stopOwnedRun = async () => {
    const response = await context.request.delete(runUrl, { headers: { Authorization: auth }, timeout: 5000 });
    if (!response.ok() && response.status() !== 404) {
      throw new Error(`Could not stop the browser test run (HTTP ${response.status()})`);
    }
  };
  assert.equal(run.preset, "BUSY");
  const started = performance.now();
  const elapsed = () => (performance.now() - started) / 1000;
  const waitUntil = (seconds) => delay(Math.max(0, (seconds - elapsed()) * 1000), undefined, { signal: timers.signal });
  console.log(JSON.stringify({ event, preset: run.preset, batchLimit: run.arrivalsPerSecond, target: run.targetWaiting }));
  await admin.getByRole("link", { name: "대기열 관제로 바로 가기" }).click();

  await admin.getByText("혼잡 프리셋 실행 중", { exact: true }).waitFor();

  const timeline = async () => {
    for (const second of [15, 30, 45, 60, 75, 90, 120]) {
      await waitUntil(second);
      const report = await monitor();
      const waiting = report.waiting.simulated;
      console.log(JSON.stringify({ sampleSeconds: +elapsed().toFixed(2), waiting,
        arrivals: report.totals.simulatedArrivals, issued: report.totals.admissionsIssued,
        lastFullSecondIssued: report.admissionsPerSecond }));
      assert.ok(waiting > 0 && waiting <= run.targetWaiting, `invalid simulated waiting count at ${second}s`);
      if (second === 30 || second === 60) await screenshot(admin, `shared-monitor-${second}s.png`);
    }
  };
  await Promise.all([
    timeline(),
    ...[30, 65, 125].map((seconds) => checkPassenger(seconds, waitUntil, elapsed, monitor, savedAdmin)),
  ]);

  await admin.getByRole("link", { name: "트래픽 생성", exact: true }).click();
  const [stop] = await Promise.all([
    responseAt(admin, "DELETE", (path) => path === traffic + "/" + run.id),
    admin.getByRole("button", { name: "중지", exact: true }).click(),
  ]);
  assert.equal(stop.status(), 200);
  stopOwnedRun = undefined;
  assert.equal((await stop.json()).endReason, "MANUAL");
  console.log(JSON.stringify({ stop: 200, endReason: "MANUAL" }));
} finally {
  timers.abort();
  try {
    await stopOwnedRun?.();
  } catch (failure) {
    console.error(failure.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
