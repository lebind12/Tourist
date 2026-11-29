import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const [adminOrigin, passengerOrigin, captureDir] = process.argv.slice(2);
assert.ok(adminOrigin && passengerOrigin && captureDir,
  "Usage: node frontend/e2e/t08-t09-shared-queue.pw.mjs <admin origin> <passenger origin> <capture directory>");
const event = "t08-task7-approval";
const eventPath = `/api/holiday/events/${event}`;
const traffic = "/api/admin/traffic/runs";
const responseAt = (page, method, predicate) => page.waitForResponse((response) =>
  response.request().method() === method && predicate(new URL(response.url()).pathname));
const screenshot = (page, name) => page.screenshot({ path: join(captureDir, name) });
await mkdir(captureDir, { recursive: true });
const browser = await chromium.launch();
let stopOwnedRun;
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await context.newPage();
  const passenger = await context.newPage();
  await passenger.goto(passengerOrigin + `/holiday/${event}`);
  const joinButton = passenger.getByRole("button", { name: "줄 서기" });
  await joinButton.waitFor();
  await admin.goto(adminOrigin + "/admin/traffic");
  const [login, current] = await Promise.all([
    responseAt(admin, "POST", (path) => path === "/api/admin/auth/login"),
    responseAt(admin, "GET", (path) => path === traffic + "/current"),
    admin.getByRole("button", { name: "로그인", exact: true }).click(),
  ]);
  assert.equal(login.status(), 200);
  assert.equal(current.status(), 200);
  const auth = (await current.request().allHeaders()).authorization;
  const monitor = async () => {
    const result = await context.request.get(adminOrigin + "/api/admin/queue", { headers: { Authorization: auth } });
    assert.equal(result.status(), 200);
    return result.json();
  };
  await admin.locator("label").filter({ has: admin.getByText("혼잡", { exact: true }) }).click();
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
  await admin.getByRole("link", { name: "대기열 관제로 바로 가기" }).click();
  const deadline = Date.now() + 40_000;
  let busy = await monitor();
  while (busy.waiting.simulated < 180 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    busy = await monitor();
  }
  assert.ok(busy.waiting.simulated >= 180, "crowd reached the monitored event before passenger joined");

  const positions = [];
  const positionsPath = `${eventPath}/queue-tickets/`;
  passenger.on("response", async (response) => {
    const path = new URL(response.url()).pathname;
    if (response.ok() && response.request().method() === "GET" && path.startsWith(positionsPath)) {
      const value = await response.json();
      positions.push(value.position);
    }
  });
  const admitted = responseAt(passenger, "POST", (path) => path.endsWith("/admission"));
  void admitted.catch(() => {});
  const [joined, first] = await Promise.all([
    responseAt(passenger, "POST", (path) => path === positionsPath.slice(0, -1)),
    responseAt(passenger, "GET", (path) => path.startsWith(positionsPath)),
    joinButton.click(),
  ]);
  assert.equal(joined.status(), 201);
  assert.equal(first.status(), 200);
  const initial = (await first.json()).position;
  assert.ok(initial > 1, "passenger starts behind existing visitors");
  const fingerprint = createHash("sha256").update((await joined.json()).id).digest("hex");
  const shared = await monitor();
  assert.ok(shared.waiting.actual >= 1);
  assert.ok(shared.waiting.simulated > 0);
  assert.ok(shared.flows.some((flow) => flow.id === fingerprint && flow.actor === "ACTUAL"));
  await screenshot(passenger, "passenger-waiting.png");
  await screenshot(admin, "shared-monitor.png");

  const admit = await admitted;
  assert.equal(admit.status(), 200);
  assert.ok(positions.some((position) => position < initial), "passenger position decreases");
  const [trips] = await Promise.all([
    responseAt(passenger, "GET", (path) => path === eventPath + "/trips"),
    passenger.getByRole("button", { name: /체험 계정으로 바로 시작/ }).click(),
  ]);
  assert.equal(trips.status(), 200);
  const count = (await trips.json()).items.length;
  assert.ok(count > 0);
  const [seats] = await Promise.all([
    responseAt(passenger, "GET", (path) => path.startsWith(eventPath + "/trips/") && path.endsWith("/seats")),
    passenger.getByRole("button", { name: /좌석 보기/ }).first().click(),
  ]);
  assert.equal(seats.status(), 200);
  await passenger.getByRole("heading", { name: "좌석 선택" }).waitFor();
  await screenshot(passenger, "real-seats.png");

  await admin.getByRole("link", { name: "트래픽 생성", exact: true }).click();
  const [stop] = await Promise.all([
    responseAt(admin, "DELETE", (path) => path === traffic + "/" + run.id),
    admin.getByRole("button", { name: "중지", exact: true }).click(),
  ]);
  assert.equal(stop.status(), 200);
  stopOwnedRun = undefined;
  assert.equal((await stop.json()).endReason, "MANUAL");
  console.log(JSON.stringify({
    event, simulatedBeforeJoin: busy.waiting.simulated, position: initial, laterPositions: positions,
    monitored: shared.waiting, sameActualFlow: true, trips: count,
    http: { login: 200, start: 201, join: 201, position: 200, monitor: 200, admit: 200, trips: 200, seats: 200, stop: 200 },
  }, null, 2));
} finally {
  try {
    await stopOwnedRun?.();
  } catch (failure) {
    console.error(failure.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
