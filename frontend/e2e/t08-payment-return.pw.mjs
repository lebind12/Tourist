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
  delete process.env.VITE_USE_MOCK;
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
    confirm = () => ({ json: { id: hold, status: "CONFIRMED" } }), lose = undefined, legacy = false, stored = {} } = {}) {
    const context = await browser.newContext({
      baseURL: `http://127.0.0.1:${server.httpServer.address().port}`, serviceWorkers: "block",
    });
    scope.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const calls = [];
    await context.route("**/api/member/auth/refresh", (route) => route.fulfill(refresh()));
    await context.route("**/api/member/auth/login", (route) => route.fulfill(session(route.request().postDataJSON().email.split("@")[0])));
    await context.route(`**/api/transport/reservations/${hold}`, (route) => route.fulfill(lookup(route.request().headers())));
    let first = true;
    await context.route(`**/api/holiday/events/${event}/trips/11/hold/${hold}/payment/confirm`, (route) => {
      const lost = first && lose;
      first = false;
      if (lost === "before-request") return route.abort("connectionreset");
      calls.push({ body: route.request().postDataJSON(), authorization: route.request().headers().authorization });
      const response = confirm();
      return lost === "after-response" ? route.abort("connectionreset") : route.fulfill(response);
    });
    await page.addInitScript(({ event, hold, amount, legacy, stored }) => {
      if (sessionStorage.getItem("initialized")) return;
      const checkout = { eventId: event, holdId: hold, amount, tripId: "11", windowId: "window", admission: "admission", ...stored };
      if (!legacy) checkout.memberId = "owner";
      sessionStorage.setItem("tourist-holiday-payment", JSON.stringify(checkout));
      if (!legacy) sessionStorage.setItem(`tourist-holiday-payment:${event}:${hold}`, JSON.stringify(checkout));
      sessionStorage.setItem("initialized", "yes");
    }, { event, hold, amount, legacy, stored });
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
      lookup: () => available ? reservation("CONFIRMED") : reservation("CONFIRMING"),
    });
    await page.goto(callback());
    await heading(page, pending);
    await page.reload();
    await heading(page, pending);
    available = true;
    await heading(page, confirmed);
    once(calls);
  });

  for (const lose of ["before-request", "after-response"]) {
    await t.test(`losing approval ${lose} recovers the reservation with one server approval`, async (scope) => {
      let status = "PAYMENT_PENDING";
      const reads = [];
      const { page, calls } = await setup(scope, {
        lose,
        lookup: () => { reads.push(status); return reservation(status); },
        confirm: () => {
          status = "CONFIRMED";
          return { json: { id: hold, status } };
        },
      });
      await page.goto(callback());
      if (lose === "before-request") {
        await heading(page, pending);
        await page.reload();
      }
      await heading(page, confirmed);
      assert.equal(status, "CONFIRMED");
      assert.deepEqual(reads, [lose === "before-request" ? "PAYMENT_PENDING" : "CONFIRMED"]);
      once(calls);
    });
  }

  for (const firstStatus of ["PAYMENT_PENDING", "CONFIRMING"]) {
    await t.test(`a lost decline resolves after an initial ${firstStatus} lookup`, async (scope) => {
      let reads = 0;
      const { page } = await setup(scope, {
        lose: "after-response",
        lookup: () => reservation(++reads === 1 ? firstStatus : "PAYMENT_PENDING"),
        confirm: () => ({ status: 409, json: { code: "PAYMENT_DECLINED" } }),
      });
      await page.goto(callback());
      await heading(page, "결제가 거절됐어요");
      await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).waitFor();
    });
  }

  await t.test("a different callback key cannot retry an unacknowledged order", async (scope) => {
    const { page, calls } = await setup(scope, { lose: "before-request", lookup: () => reservation("PAYMENT_PENDING") });
    await page.goto(callback());
    await heading(page, pending);
    await page.goto(callback({ ...approval, paymentKey: "other-test-key" }));
    await heading(page, "결제를 완료하지 못했어요");
    assert.equal(calls.length, 0);
    await page.goto(callback());
    await heading(page, confirmed);
    once(calls);
  });

  await t.test("a mismatched reservation amount cannot authorize a retry", async (scope) => {
    const { page, calls } = await setup(scope, {
      lose: "before-request",
      lookup: () => ({ json: { id: hold, amount: amount + 1, status: "PAYMENT_PENDING" } }),
    });
    const detail = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/transport/reservations/${hold}`);
    await page.goto(callback());
    await detail;
    await heading(page, pending);
    assert.equal(calls.length, 0);
  });

  await t.test("a legacy confirmed history entry leads to My Reservations", async (scope) => {
    const { page, calls } = await setup(scope, { refresh: () => ({ status: 401, json: {} }) });
    await page.goto(path);
    await page.evaluate(() => history.replaceState({ holidayPayment: "confirmed" }, ""));
    await page.reload();
    await heading(page, "내 예약에서 결제 결과를 확인해 주세요");
    await page.route((url) => url.pathname === "/api/cart/reservations", (route) => {
      assert.equal(route.request().headers().authorization, "Bearer owner");
      const upcoming = new URL(route.request().url()).searchParams.get("period") === "UPCOMING";
      return route.fulfill({ json: { items: upcoming ? [{
        id: hold, kind: "HOLIDAY", title: "KTX 명절 예약", detail: "좌석 1A", status: "CONFIRMED",
        amount, party: "1명", routeId: "1-2", paidAt: "2027-01-29T09:00:00+09:00",
        selection: { tripId: "11", grade: "STANDARD", passengers: 1, date: "2027-01-29" }, startsAt: "2027-01-29T10:00:00+09:00", endsAt: "2027-01-29T12:00:00+09:00",
      }] : [] } });
    });
    await page.getByRole("link", { name: "내 예약 보기" }).click();
    await heading(page, "로그인이 필요한 페이지예요");
    await page.getByLabel("이메일").fill("owner@example.com");
    await page.getByLabel("비밀번호").fill("test-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await heading(page, "내 예약");
    await heading(page, "KTX 명절 예약");
    assert.equal(calls.length, 0);
  });

  for (const [key, recorded] of [[approval.paymentKey, true], [approval.paymentKey, false], [undefined, false]]) {
    await t.test(`older checking order with ${recorded ? "recorded decline" : key ? "missing decline" : "no saved key"} offers a new payment without resubmitting`, async (scope) => {
      const keys = [];
      const { page, calls } = await setup(scope, {
        stored: { phase: "checking", paymentKey: key },
        lookup: (headers) => {
          keys.push(headers["x-transport-payment-key"]);
          if (keys.length === 1) return reservation("CONFIRMING");
          const detail = reservation("PAYMENT_PENDING");
          return recorded ? { ...detail, headers: { "X-Transport-Payment-Result": "PAYMENT_DECLINED" } } : detail;
        },
      });
      await page.goto(callback());
      await heading(page, pending);
      assert.equal(await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).count(), 0);
      await heading(page, recorded ? "결제가 거절됐어요" : "이전 결제 결과를 확인하지 못했어요");
      await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).waitFor();
      assert.deepEqual(keys, [key, key]);
      assert.equal(calls.length, 0);
    });
  }

  for (const recorded of [false, true]) {
    await t.test(`unversioned submitted order with ${recorded ? "saved refusal" : "unknown result"} does not retry its old key`, async (scope) => {
      const { page, calls } = await setup(scope, {
        stored: { phase: "submitted", paymentKey: approval.paymentKey },
        lookup: () => ({ ...reservation("PAYMENT_PENDING"), headers: recorded ? { "X-Transport-Payment-Result": "PAYMENT_DECLINED" } : {} }),
      });
      await page.goto(callback());
      await heading(page, recorded ? "결제가 거절됐어요" : "이전 결제 결과를 확인하지 못했어요");
      await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).waitFor();
      assert.equal(calls.length, 0);
    });
  }

  await t.test("a fast device clock does not turn an active hold into an expired receipt on reload", async (scope) => {
    const { page, calls } = await setup(scope, {
      stored: { phase: "declined", paymentKey: approval.paymentKey },
      lookup: () => reservation("PAYMENT_PENDING"),
    });
    await page.clock.setFixedTime(new Date(Date.now() + 300_000));
    await page.goto(callback());
    await heading(page, "결제가 거절됐어요");
    await page.reload();
    await heading(page, "결제가 거절됐어요");
    await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).waitFor();
    assert.equal(calls.length, 0);
  });

  for (const terminal of ["CONFIRMED", "PAYMENT_PENDING"]) {
    await t.test(`a prior expired receipt is rechecked against ${terminal}`, async (scope) => {
      const { page, calls } = await setup(scope, {
        stored: { phase: "settled", result: "expired" },
        lookup: () => reservation(terminal),
      });
      await page.goto(path);
      await page.evaluate((holidayHold) => history.replaceState({ holidayHold }, ""), hold);
      await page.reload();
      await heading(page, terminal === "CONFIRMED" ? confirmed : "내 예약에서 결제 결과를 확인해 주세요");
      assert.equal(await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).count(), 0);
      assert.equal(calls.length, 0);
    });
  }

  for (const terminal of ["CONFIRMED", "EXPIRED"]) {
    await t.test(`revisited decline waits for lookup and displays ${terminal}`, async (scope) => {
      let reads = 0;
      const { page, calls } = await setup(scope, {
        stored: { phase: "declined", paymentKey: approval.paymentKey },
        lookup: () => ++reads === 1 ? { status: 503, json: {} } : reservation(terminal),
      });
      await page.goto(callback());
      await heading(page, pending);
      await page.getByText("예약 상태를 불러오지 못했어요. 연결을 확인해 주세요.").waitFor();
      assert.equal(await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).count(), 0);
      await heading(page, terminal === "CONFIRMED" ? confirmed : "예매 시간이 지났어요");
      assert.equal(calls.length, 0);
    });
  }

  await t.test("an expired callback drops its query and only the owner can refresh its receipt", async (scope) => {
    let member = "owner";
    let status = "PAYMENT_PENDING";
    const reads = [];
    const { page, calls } = await setup(scope, {
      stored: { phase: "declined", paymentKey: approval.paymentKey },
      refresh: () => session(member),
      lookup: (headers) => {
        reads.push({ status, keyed: Boolean(headers["x-transport-payment-key"]) });
        return status === "PAYMENT_PENDING"
          ? { ...reservation(status), headers: { "X-Transport-Hold-Elapsed": "true" } }
          : reservation(status);
      },
    });
    await page.clock.setFixedTime(new Date(Date.now() - 300_000));
    await page.goto(callback({ ...approval, paymentType: "NORMAL" }));
    await heading(page, "예매 시간이 지났어요");
    const cleanLink = new URL(page.url());
    assert.ok(!cleanLink.search, "the expired callback removes all query parameters");
    assert.deepEqual(await page.evaluate(() => Object.keys(history.state)), ["holidayHold"]);
    assert.deepEqual(await page.evaluate(({ event, hold }) => {
      const receipt = sessionStorage.getItem(`tourist-holiday-payment:${event}:${hold}`);
      return Object.keys(JSON.parse(receipt)).sort();
    }, { event, hold }), ["amount", "eventId", "holdId", "memberId", "phase", "result"]);

    await page.reload();
    await heading(page, "예매 시간이 지났어요");
    status = "EXPIRED";
    await page.reload();
    await heading(page, "예매 시간이 지났어요");
    assert.ok(!new URL(page.url()).search, "refresh keeps the URL clean");
    assert.equal(await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).count(), 0);

    member = "other";
    await page.reload();
    await heading(page, "로그인하고 결제를 확인해 주세요");
    assert.deepEqual(reads, [
      { status: "PAYMENT_PENDING", keyed: true },
      { status: "PAYMENT_PENDING", keyed: false },
      { status: "EXPIRED", keyed: false },
    ]);
    assert.equal(calls.length, 0);

    const otherContext = await browser.newContext({ serviceWorkers: "block" });
    scope.after(() => otherContext.close());
    const otherPage = await otherContext.newPage();
    otherPage.setDefaultTimeout(6000);
    const orderRequests = [];
    await otherContext.route((url) => url.pathname.startsWith("/api/"), (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith("/api/transport/reservations/") || pathname.includes("/payment/confirm")) {
        orderRequests.push(route.request().method());
      }
      return route.fulfill({ status: 401, json: {} });
    });
    await otherPage.goto(cleanLink.href);
    await heading(otherPage, "내 예약에서 결제 결과를 확인해 주세요");
    assert.deepEqual(orderRequests, []);
  });

  await t.test("server preparation can reject a hold that expired after lookup", async (scope) => {
    const { page, calls } = await setup(scope, {
      stored: { phase: "checking" },
      lookup: () => reservation("PAYMENT_PENDING"),
    });
    await page.route(`**/api/holiday/events/${event}/trips/11/hold/${hold}/payment`, (route) => {
      assert.equal(route.request().headers().authorization, "Bearer owner");
      return route.fulfill({ status: 410, json: { code: "HOLD_EXPIRED" } });
    });
    await page.clock.setFixedTime(new Date(Date.now() - 300_000));
    await page.goto(callback());
    await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).click();
    await heading(page, "예매 시간이 지났어요");
    assert.ok(!new URL(page.url()).search, "the older server's 410 leaves a clean URL");
    assert.equal(calls.length, 0);
  });

  await t.test("a revisited decline belongs only to the original account", async (scope) => {
    let reads = 0;
    const { page, calls } = await setup(scope, {
      stored: { phase: "declined", paymentKey: approval.paymentKey },
      refresh: () => session("other"),
      lookup: () => { reads++; return reservation("PAYMENT_PENDING"); },
    });
    await page.goto(callback());
    await heading(page, "로그인하고 결제를 확인해 주세요");
    assert.equal(await page.getByRole("button", { name: "다른 결제수단으로 다시 시도" }).count(), 0);
    assert.equal(reads, 0);
    assert.equal(calls.length, 0);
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
  return { json: { id: hold, amount, status, holdExpiresAt: new Date(Date.now() + 120_000).toISOString() } };
}
