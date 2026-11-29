import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const event = "test";
const hold = "T-receipt";
const amount = 10_000;
const path = `/holiday/${event}/payment-return`;
const approval = { orderId: `transport-${hold}`, paymentKey: "test-payment-key", amount };
const callback = (value = approval) => path + "?" + new URLSearchParams(value);
const confirmed = "명절 예매가 완료됐어요";
const pending = "결제 결과를 기다리고 있어요";

test("holiday payment return preserves the original order across browser and authentication failures", async (t) => {
  process.env.VITE_USE_MOCK = "false";
  const server = await createServer({
    root: new URL("..", import.meta.url).pathname,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());

  async function setup(scope, { refresh = () => session("owner"), lookup = () => ({ status: 503, json: {} }),
    confirm = () => ({ json: { id: hold, status: "CONFIRMED" } }), legacy = false } = {}) {
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${server.httpServer.address().port}` });
    scope.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const calls = [];
    await context.route("**/api/member/auth/refresh", (route) => route.fulfill(refresh()));
    await context.route("**/api/member/auth/login", (route) => route.fulfill(session(route.request().postDataJSON().email.split("@")[0])));
    await context.route(`**/api/transport/reservations/${hold}`, (route) => route.fulfill(lookup()));
    await context.route(`**/api/holiday/events/${event}/trips/11/hold/${hold}/payment/confirm`, (route) => {
      calls.push({ body: route.request().postDataJSON(), authorization: route.request().headers().authorization });
      return route.fulfill(confirm());
    });
    await page.addInitScript(({ event, hold, amount, legacy }) => {
      if (sessionStorage.getItem("initialized")) return;
      const checkout = { eventId: event, holdId: hold, amount, tripId: "11", windowId: "window", admission: "admission" };
      if (!legacy) checkout.memberId = "owner";
      sessionStorage.setItem("tourist-holiday-payment", JSON.stringify(checkout));
      if (!legacy) sessionStorage.setItem(`tourist-holiday-payment:${event}:${hold}`, JSON.stringify(checkout));
      sessionStorage.setItem("initialized", "yes");
    }, { event, hold, amount, legacy });
    return { page, calls };
  }

  const heading = (page, name) => page.getByRole("heading", { name }).waitFor();
  const once = (calls) => assert.deepEqual(calls, [{ body: approval, authorization: "Bearer owner" }]);

  await t.test("replaying the original callback or refreshing its cleaned URL shows one confirmed payment", async (scope) => {
    let member = "owner";
    const { page, calls } = await setup(scope, { refresh: () => session(member) });
    await page.goto(callback());
    await heading(page, confirmed);
    await page.reload();
    await heading(page, confirmed);
    await page.goto("/holiday/seollal");
    await page.goto(callback());
    await heading(page, confirmed);
    assert.equal(new URL(page.url()).search, "");
    member = "other";
    await page.goto(callback());
    await heading(page, "로그인하고 결제를 확인해 주세요");
    once(calls);
  });

  await t.test("an unavailable owner lookup after admission expiry stays pending until confirmed", async (scope) => {
    let available = false;
    const { page, calls } = await setup(scope, {
      confirm: () => ({ status: 410, json: { code: "ADMISSION_EXPIRED" } }),
      lookup: () => available ? reservation("CONFIRMED") : { status: 503, json: {} },
    });
    const unavailable = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/transport/reservations/${hold}` && response.status() === 503);
    await page.goto(callback());
    await heading(page, pending);
    await unavailable;
    available = true;
    await heading(page, confirmed);
    once(calls);
  });

  await t.test("a temporarily unavailable session resumes approval after refresh recovers", async (scope) => {
    let refreshes = 0;
    const { page, calls } = await setup(scope, {
      refresh: () => ++refreshes === 1 ? { status: 503, json: {} } : session("owner"),
    });
    await page.goto(callback());
    await heading(page, pending);
    await heading(page, confirmed);
    once(calls);
  });

  await t.test("sign-in with the original member resumes the same callback and blocks another member", async (scope) => {
    const { page, calls } = await setup(scope, { refresh: () => ({ status: 401, json: {} }) });
    await page.goto(callback());
    await heading(page, "로그인하고 결제를 확인해 주세요");
    await page.getByLabel("이메일").fill("other@example.com");
    await page.getByLabel("비밀번호").fill("test-password");
    const wrongLogin = page.waitForResponse("**/api/member/auth/login");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await wrongLogin;
    await heading(page, "로그인하고 결제를 확인해 주세요");
    await page.getByText("예매할 때 사용한 계정으로 로그인해 주세요.").waitFor();
    assert.equal(calls.length, 0);
    await page.getByLabel("이메일").fill("owner@example.com");
    await page.getByLabel("비밀번호").fill("test-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await heading(page, confirmed);
    once(calls);
  });

  await t.test("reopening an uncertain approval verifies the reservation without posting again", async (scope) => {
    let available = false;
    const { page, calls } = await setup(scope, {
      confirm: () => ({ status: 503, json: { code: "PAYMENT_UNKNOWN" } }),
      lookup: () => available ? reservation("CONFIRMED") : reservation("PAYMENT_PENDING"),
    });
    await page.goto(callback());
    await heading(page, pending);
    await page.reload();
    await heading(page, pending);
    available = true;
    await heading(page, confirmed);
    once(calls);
  });

  await t.test("a checkout saved by the previous version verifies ownership before approval", async (scope) => {
    let reads = 0;
    const { page, calls } = await setup(scope, {
      legacy: true,
      lookup: () => { reads += 1; return reservation("PAYMENT_PENDING"); },
    });
    await page.goto(callback());
    await heading(page, confirmed);
    assert.equal(reads, 1);
    once(calls);
  });

  await t.test("unmatched orders and amounts preserve the real checkout and its later receipt", async (scope) => {
    const { page, calls } = await setup(scope);
    for (const value of [{ ...approval, amount: 999 }, { ...approval, orderId: "transport-T-other" }]) {
      await page.goto(callback(value));
      await heading(page, "결제를 완료하지 못했어요");
    }
    assert.equal(calls.length, 0);
    await page.goto(callback());
    await heading(page, confirmed);
    await page.goto(callback({ ...approval, amount: 999 }));
    await heading(page, "결제를 완료하지 못했어요");
    once(calls);
  });
});

function session(id) {
  return { json: { accessToken: id, member: { id, kind: "regular", email: id + "@example.com", displayName: id } } };
}

function reservation(status) {
  return { json: { id: hold, amount, status } };
}
