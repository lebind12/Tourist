import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

const opening = Date.parse("2027-02-01T10:00:00+09:00");
const livePath = "/holiday/seollal";

async function at(page, milliseconds) {
  await page.clock.setFixedTime(new Date(opening + milliseconds));
}

async function join(page) {
  await page.getByRole("button", { name: "줄 서기", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  await page.getByLabel("내 대기 순번", { exact: true }).waitFor();
  await page.locator("h1:focus").filter({ hasText: "예매 대기 중이에요" }).waitFor();
}

async function enter(page, milliseconds) {
  await at(page, milliseconds);
  await page.getByRole("heading", { name: "입장했어요", exact: true }).waitFor();
  await page.locator('input[name="email"]:focus').waitFor();
}

async function openDemo(page, name) {
  const demo = page.getByRole("button", { name: "데모 조작" });
  if (await demo.getAttribute("aria-expanded") === "false") await demo.click();
  await page.getByRole("button", { name, exact: true }).click();
}

test("the opening countdown gates queue entry, then login unlocks a timed seat hold and checkout notice", async (t) => {
  const { page, context } = await mockBrowser(t);
  const jsRequests = new Set();
  page.on("request", (request) => { if (request.resourceType() === "script") jsRequests.add(new URL(request.url()).pathname); });
  await at(page, -42 * 24 * 60 * 60 * 1000);
  await page.goto("/holiday/seollal-preview");
  await page.getByRole("heading", { name: /2027 설 특별 예매/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "줄 서기", exact: true }).isDisabled(), true);
  await page.getByRole("timer", { name: "예매 오픈까지" }).waitFor();
  await page.getByRole("button", { name: "데모 조작" }).waitFor();
  await capture(page, "b-event-countdown");

  const admin = await context.newPage();
  await at(admin, 0);
  await admin.goto("/admin/traffic");
  await admin.getByRole("button", { name: "로그인", exact: true }).click();
  await admin.getByRole("radio", { name: /오픈 직후/ }).check();
  await admin.getByRole("button", { name: "실행", exact: true }).click();
  await admin.getByRole("heading", { name: "오픈 직후 프리셋 실행 중" }).waitFor();

  await at(page, 500);
  await page.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  await capture(page, "b-event-open");
  await join(page);
  await page.getByText(/새로고침하거나 창을 닫으면 맨 뒤로/).waitFor();
  await page.getByRole("progressbar", { name: "대기 진행률" }).waitFor();
  await page.getByLabel("내 대기 순번", { exact: true }).getByText("1,501", { exact: true }).waitFor();
  assert.equal([...jsRequests].some((path) => /\/(EntryLogin|Booking|SeatSelection)\.tsx$/.test(path)), false);
  await capture(page, "b-queue");
  await admin.getByRole("link", { name: "대기열 관제로 바로 가기" }).click();
  await admin.waitForFunction(() => document.querySelector("canvas")?.textContent?.includes("이 브라우저의 대기·입장 표식 1개"));
  if (process.env.TOURIST_E2E_CAPTURES) {
    await at(admin, 32_000);
    await admin.waitForFunction(() => {
      const description = document.querySelector("canvas")?.textContent ?? "";
      return description.includes("이 브라우저의 대기·입장 표식 1개") && /결제 완료 [1-9][0-9,]*명/.test(description);
    });
    await capture(admin, "c-queue-with-self");
  }

  await at(page, 30_000);
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="내 대기 순번"] strong')?.textContent?.replaceAll(",", "")) < 1501);
  await enter(page, 63_000);

  await page.getByRole("timer", { name: "입장권 남은 시간" }).waitFor();
  await page.getByRole("button", { name: "체험 계정으로 바로 시작" }).waitFor();
  await capture(page, "b-entered-login");
  await page.getByRole("button", { name: "체험 계정으로 바로 시작" }).press("Enter");
  await page.getByRole("heading", { name: "운행편 선택" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /KTX 107.*매진/ }).isDisabled(), true);
  await capture(page, "b-trains");
  await page.getByRole("button", { name: "KTX 101 좌석 보기" }).click();
  await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
  await page.getByRole("button", { name: /^1호차 1A / }).press("Space");
  await page.getByRole("button", { name: /^1호차 1A /, pressed: true }).waitFor();
  await page.getByRole("button", { name: /^1호차 1A / }).press("ArrowDown");
  await page.getByRole("button", { name: /^1호차 1B / }).and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Space");
  await page.getByText("2 / 4매", { exact: true }).waitFor();
  await page.getByRole("timer", { name: "좌석 홀드 남은 시간" }).waitFor();
  await page.getByText("119,600원", { exact: true }).waitFor();
  await capture(page, "b-seatmap-ktx");
  await page.getByRole("button", { name: /^2호차/ }).click();
  await page.getByText("특실 2-1", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^1호차 \d+석$/ }).click();
  await page.getByRole("button", { name: /^1호차 1C / }).click();
  await page.getByText("3 / 4매", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^1호차 1D / }).click();
  await page.getByText("4 / 4매", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^1호차 2A / }).click();
  await page.getByText("최대 4매까지 선택할 수 있어요.", { exact: true }).waitFor();
  await capture(page, "b-seat-limit");
  await page.getByRole("button", { name: "결제하기" }).click();
  const payment = page.getByRole("dialog", { name: "결제 안내" });
  await payment.getByText("이 모드에서는 좌석 선택까지 체험할 수 있어요.").waitFor();
  await payment.getByRole("button", { name: "닫기" }).click();
  await at(page, 365_000);
  await page.getByText("좌석 확보 시간이 지났어요. 다시 선택해 주세요.").waitFor();
  assert.equal(await page.getByRole("button", { name: "결제하기" }).isDisabled(), true);
  await page.getByRole("button", { name: "운행편 목록" }).click();
  await page.getByRole("button", { name: "고속버스 301 좌석 보기" }).click();
  await page.getByRole("heading", { name: "버스 좌석 배치도" }).waitFor();
  await page.getByText("28인승 우등", { exact: true }).waitFor();
  await capture(page, "b-seatmap-bus");
});

test("an expired admission restarts at the back with a new ticket", async (t) => {
  const { page } = await mockBrowser(t, { reducedMotion: "reduce" });
  await at(page, 1000);
  await page.goto(livePath);
  await join(page);
  await enter(page, 4000);
  await at(page, 605_000);
  await page.getByRole("heading", { name: "입장 시간이 지났어요. 다시 줄을 서 주세요" }).waitFor();
  await capture(page, "b-expired");
  await page.getByRole("button", { name: "다시 줄 서기" }).click();
  await page.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  await page.getByText("맨 뒤로 다시 들어왔어요.", { exact: true }).waitFor();
});

test("one regular account cannot use admission in two windows", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  await at(page, 1000);
  await page.goto(livePath);
  await join(page);
  await enter(page, 4000);
  await page.getByLabel("이메일", { exact: true }).fill("demo@tourist.dev");
  await page.getByLabel("비밀번호", { exact: true }).fill("tourist-demo");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByRole("heading", { name: "운행편 선택" }).waitFor();

  const second = await context.newPage();
  second.setDefaultTimeout(10_000);
  await at(second, 5000);
  await second.goto(livePath);
  await join(second);
  await at(second, 8000);
  await second.getByRole("heading", { name: "이 입장권은 다른 창에서 쓰고 있어요" }).waitFor();
  await capture(second, "b-other-tab");
});

test("a sold-out response received while opening the seat map offers the service app", async (t) => {
  const { page } = await mockBrowser(t);
  await page.addInitScript(() => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (input instanceof Request && input.method === "GET" && new URL(input.url).pathname.endsWith("/ktx-101/seats")) {
        return Promise.resolve(new Response(JSON.stringify({ type: "about:blank", title: "Conflict", status: 409, code: "SOLD_OUT" }), {
          status: 409, headers: { "Content-Type": "application/problem+json" },
        }));
      }
      return originalFetch(input, init);
    };
  });
  await at(page, 1000);
  await page.goto(livePath);
  await join(page);
  await enter(page, 4000);
  await page.getByRole("button", { name: "체험 계정으로 바로 시작" }).click();
  await page.getByRole("button", { name: "KTX 101 좌석 보기" }).click();
  await page.getByRole("heading", { name: "대상 열차 좌석이 모두 팔렸어요" }).waitFor();
  await capture(page, "b-soldout");
  assert.equal(await page.getByRole("link", { name: "서비스 앱으로", exact: true }).getAttribute("href"), "/");
});

test("reloading drops the in-memory ticket and the mock panel can preview exceptions", async (t) => {
  const { page } = await mockBrowser(t, { reducedMotion: "reduce" });
  await at(page, 1000);
  await page.goto(livePath);
  await join(page);
  const confirmation = page.waitForEvent("dialog");
  const reload = page.reload();
  const dialog = await confirmation;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.accept();
  await reload;
  await page.getByRole("button", { name: "줄 서기", exact: true }).waitFor();
  assert.equal(await page.getByLabel("내 대기 순번", { exact: true }).count(), 0);
  await openDemo(page, "매진");
  await page.getByRole("heading", { name: "대상 열차 좌석이 모두 팔렸어요" }).waitFor();
});

test("a held seat survives reload while the signed-in visitor rejoins with a fresh ticket", async (t) => {
  const { page } = await mockBrowser(t, { reducedMotion: "reduce" });
  const queuePath = "/api/holiday/events/seollal/queue-tickets";
  const joinResponse = () => page.waitForResponse((response) =>
    new URL(response.url()).pathname === queuePath && response.request().method() === "POST");
  const trialResponses = [];
  const seatAndPaymentWrites = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET" && path.startsWith("/api/") && /\/hold$|checkout|payment/.test(path)) {
      seatAndPaymentWrites.push(request.method());
    }
  });
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/member/auth/trial") trialResponses.push(response);
  });

  await at(page, 1000);
  await page.goto(livePath);
  const initial = joinResponse();
  await join(page);
  const first = await (await initial).json();
  await enter(page, 4000);
  await page.getByRole("button", { name: "체험 계정으로 바로 시작" }).click();
  const train = page.getByRole("button", { name: "KTX 101 좌석 보기" });
  await train.click();
  const oldSeat = page.getByRole("button", { name: /^1호차 1A / });
  await oldSeat.click();
  await oldSeat.and(page.getByRole("button", { pressed: true })).waitFor();
  await capture(page, "reload-before-hold");

  await page.reload();
  await page.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "좌석 선택" }).count(), 0);
  await capture(page, "reload-event");

  const next = joinResponse();
  await join(page);
  const second = await (await next).json();
  assert.notEqual(second.id, first.id);
  assert.ok(second.sequence > first.sequence);
  await at(page, 8000);
  await train.click();
  assert.equal(trialResponses.length, 1);
  assert.ok(await oldSeat.isDisabled());
  const otherSeat = page.getByRole("button", { name: /^1호차 1B / });
  await otherSeat.click();
  await otherSeat.and(page.getByRole("button", { pressed: true })).waitFor();
  await capture(page, "reload-fresh-hold");
  await at(page, 305_000);
  await oldSeat.and(page.getByRole("button", { name: /선택 가능/ })).waitFor();
  assert.equal(await otherSeat.getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "결제하기" }).click();
  const payment = page.getByRole("dialog", { name: "결제 안내" });
  await payment.getByText("이 모드에서는 좌석 선택까지 체험할 수 있어요.").waitFor();
  await payment.getByRole("button", { name: "닫기" }).click();

  await page.evaluate(() => history.pushState(null, "", "#seats"));
  await page.goBack();
  await page.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "좌석 선택" }).count(), 0);
  await page.goto(livePath + "/trips/ktx-101");
  await page.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "좌석 선택" }).count(), 0);
  assert.deepEqual(seatAndPaymentWrites, ["PUT", "PUT"]);
});

async function enterAndHold(page) {
  await at(page, 1000);
  await page.goto(livePath);
  await join(page);
  await enter(page, 4000);
  const login = waitForPost(page, "/member/auth/trial");
  await page.getByRole("button", { name: "체험 계정으로 바로 시작" }).click();
  await page.getByRole("button", { name: "KTX 101 좌석 보기" }).click();
  await page.getByRole("button", { name: /^1호차 1A / }).click();
  await page.getByRole("button", { name: /^1호차 1A /, pressed: true }).waitFor();
  return (await login).json();
}

function waitForPost(page, path) {
  return page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(path));
}

for (const serverApplied of [false, true]) {
  test(`a second reload recovers the same tab when the trips claim was ${serverApplied ? "applied" : "not applied"}`, async (t) => {
    const { page } = await mockBrowser(t);
    const original = await enterAndHold(page);
    await page.reload();
    await page.evaluate((applied) => {
      const fetchTrips = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "GET" || !new URL(request.url).pathname.endsWith("/holiday/events/seollal/trips")) {
          return fetchTrips(input, init);
        }
        document.body.dataset.interruptedTrips = applied ? String((await fetchTrips(input, init)).status) : "not-sent";
        return new Promise(() => {});
      };
    }, serverApplied);
    const secondTicket = waitForPost(page, "/queue-tickets");
    await join(page);
    const second = await (await secondTicket).json();
    await at(page, 8000);
    await page.waitForFunction((expected) => document.body.dataset.interruptedTrips === expected, serverApplied ? "200" : "not-sent");
    await page.reload();
    const thirdTicket = waitForPost(page, "/queue-tickets");
    const refreshed = waitForPost(page, "/member/auth/refresh");
    await join(page);
    const third = await (await thirdTicket).json();
    assert.notEqual(third.id, second.id);
    assert.ok(third.sequence > second.sequence);
    await at(page, 12000);
    assert.equal((await (await refreshed).json()).member.id, original.member.id);
    const train = page.getByRole("button", { name: "KTX 101 좌석 보기" });
    const conflict = page.getByRole("heading", { name: "이 입장권은 다른 창에서 쓰고 있어요" });
    await train.or(conflict).waitFor();
    assert.equal(await conflict.count(), 0);
    await train.click();
    assert.ok(await page.getByRole("button", { name: /^1호차 1A / }).isDisabled());
  });
}

test("real Chromium history cache restores MSW before rejoining and preserves a paid reservation", async (t) => {
  const { page } = await mockBrowser(t, {}, { backForwardCache: true });
  await page.addInitScript(() => {
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) sessionStorage.setItem("t08-e2e-history-restored", "true");
    });
  });
  const session = await enterAndHold(page);
  const lookupReservation = () => page.evaluate(async (accessToken) => {
    const headers = { Authorization: "Bearer " + accessToken };
    const response = await fetch("/api/cart/reservations/R-2291", { headers });
    if (!response.ok) throw new Error("Reservation lookup returned " + response.status);
    return response.json();
  }, session.accessToken);
  await page.evaluate(async (accessToken) => {
    const headers = { Authorization: "Bearer " + accessToken };
    await fetch("/api/cart/notifications/read", { method: "PUT", headers });
  }, session.accessToken);
  const before = await lookupReservation();
  assert.equal(before.status, "CONFIRMED");
  assert.ok(before.paidAt);

  await page.goto("/e2e/history-away.html");
  const eventResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/holiday/events/seollal") && response.request().method() === "GET");
  await page.goBack({ waitUntil: "commit" });
  const restored = await eventResponse;
  assert.equal(await page.evaluate(() => sessionStorage.getItem("t08-e2e-history-restored")), "true");
  assert.ok(restored.fromServiceWorker());
  assert.equal(restored.status(), 200);
  await page.getByRole("heading", { name: "지금 줄을 설 수 있어요" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "좌석 선택" }).count(), 0);
  const fresh = waitForPost(page, "/queue-tickets");
  const refreshed = waitForPost(page, "/member/auth/refresh");
  await join(page);
  assert.equal((await fresh).status(), 201);
  assert.ok((await (await fresh).json()).sequence > 1);
  await at(page, 8000);
  const loggedIn = await (await refreshed).json();
  assert.equal(loggedIn.member.id, session.member.id);
  await page.getByRole("button", { name: "KTX 101 좌석 보기" }).waitFor();
  assert.deepEqual(await lookupReservation(), before);
});

test("the nine mock destinations follow admission and live seat-map requests", async (t) => {
  const { page } = await mockBrowser(t, { reducedMotion: "reduce" });
  await at(page, 1000);
  await page.goto(livePath);
  await page.getByRole("button", { name: "줄 서기", exact: true }).waitFor();
  await page.getByRole("button", { name: "데모 조작" }).press("Enter");
  assert.equal(await page.locator("#holiday-demo-controls button").count(), 9);
  const replies = [];
  page.on("response", (response) => {
    if (response.ok() && response.url().includes("/api/")) replies.push(new URL(response.url()).pathname);
  });
  await openDemo(page, "입장");
  await page.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  await enter(page, 4000);
  await openDemo(page, "좌석");
  await page.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  await at(page, 7000);
  await page.getByRole("group", { name: /^열차 1호차 좌석/ }).waitFor();
  assert.ok(replies.some((path) => path.endsWith("/admission")));
  assert.ok(replies.some((path) => path.endsWith("/member/auth/trial")));
  assert.ok(replies.some((path) => path.endsWith("/trips/ktx-101/seats")));
  await openDemo(page, "버스 배치도");
  await page.getByRole("heading", { name: "예매 대기 중이에요" }).waitFor();
  await at(page, 10000);
  await page.getByRole("group", { name: "버스 우등 1-2 좌석" }).waitFor();
  assert.ok(replies.some((path) => path.endsWith("/trips/bus-301/seats")));
});
