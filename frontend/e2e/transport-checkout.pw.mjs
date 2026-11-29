import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function transportCart(t, blocked) {
  const { page } = await mockBrowser(t);
  if (blocked) await page.addInitScript(({ stage, eventId }) => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, location.origin).pathname;
      const method = input instanceof Request ? input.method : init?.method;
      if ((stage === "cart" && method === "POST" && /^\/api\/cart\/items\/[^/]+\/start$/.test(path)) ||
          (stage === "seats" && method === "PUT" && /^\/api\/transport\/reservations\/[^/]+\/seats$/.test(path))) {
        return Promise.resolve(new Response(JSON.stringify({
          type: "about:blank", title: "Conflict", status: 409, code: "HOLIDAY_ONLY", holidayEventId: eventId,
        }), { status: 409, headers: { "Content-Type": "application/problem+json" } }));
      }
      return originalFetch(input, init);
    };
  }, blocked);
  await page.clock.install({ time: new Date("2027-01-26T12:00:00+09:00") });
  await page.goto("/cart");
  const login = page.waitForResponse((response) => response.url().endsWith("/member/auth/trial") && response.status() === 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const { accessToken } = await (await login).json();
  const status = await page.evaluate(async (token) => {
    const result = await fetch("/api/cart/items", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "TRANSPORT", selection: {
        tripId: "ktx-107", date: "2027-01-29", grade: "STANDARD", passengers: 2,
      } }),
    });
    return result.status;
  }, accessToken);
  assert.equal(status, 201);
  await page.reload();
  return page;
}

async function start(page) {
  await page.getByRole("article").filter({ hasText: /KTX 서울역.*부산역/ }).getByRole("button", { name: "예약하기" }).click();
}

async function checkout(t, blocked) {
  const page = await transportCart(t, blocked);
  await start(page);
  await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
  return page;
}

async function hold(page) {
  await page.getByRole("button", { name: /1호차 1A 창가 선택 가능/ }).click();
  assert.equal(await page.getByRole("button", { name: "좌석 확정하고 결제하기" }).isDisabled(), true);
  await page.getByRole("button", { name: "3호차", exact: true }).click();
  await page.getByRole("button", { name: /3호차 1A 창가 선택 가능/ }).click();
  await page.getByText("2 / 2석 선택").waitFor();
  await capture(page, "transport-seats");
  await page.getByRole("button", { name: "좌석 확정하고 결제하기" }).click();
  await page.getByRole("heading", { name: "결제", exact: true }).waitFor();
}

test("books two seats across cars, restores the hold, and resolves payment into My Reservations", async (t) => {
  const page = await checkout(t);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({ width: 1440, height: 900 });
  await hold(page);
  await page.reload();
  await page.getByRole("heading", { name: "결제", exact: true }).waitFor();
  await page.getByText("1호차 1A, 3호차 1A").waitFor();
  await capture(page, "transport-payment");
  await page.getByRole("button", { name: "토스 결제창 열기" }).click();
  const dialog = page.getByRole("dialog", { name: "테스트 결제" });
  await dialog.getByLabel("결제 결과").selectOption("unknown");
  await dialog.getByRole("button", { name: "결제 요청" }).click();
  await page.getByRole("heading", { name: "결제 확인 중" }).waitFor();
  await page.clock.runFor(8_000);
  await page.getByRole("heading", { name: "예약 완료" }).waitFor();
  await capture(page, "transport-complete");
  await page.getByRole("link", { name: "내 예약 보기" }).click();
  await page.getByRole("heading", { name: /KTX 서울역.*부산역/ }).waitFor();
});

test("shows other dates after a declined payment and switches trips after expiry", async (t) => {
  const page = await checkout(t);
  await hold(page);
  await page.getByRole("button", { name: "토스 결제창 열기" }).click();
  const dialog = page.getByRole("dialog", { name: "테스트 결제" });
  await dialog.getByLabel("결제 결과").selectOption("declined");
  await dialog.getByRole("button", { name: "결제 요청" }).click();
  await page.getByRole("alert").getByText(/결제가 거절됐어요/).waitFor();
  const otherDate = page.getByRole("listitem").filter({ hasText: "다른 날짜" });
  await otherDate.waitFor();
  assert.equal(await otherDate.getByRole("button", { name: "이 운행편으로 바꾸기" }).count(), 0);
  await page.clock.fastForward(301_000);
  await page.getByRole("heading", { name: "홀드 만료" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "홀드 만료" }).waitFor();
  await otherDate.getByRole("button", { name: "이 운행편으로 바꾸기" }).click();
  await page.getByRole("heading", { name: "좌석 선택" }).waitFor();
  assert.match(page.url(), /\/checkout$/);
});

test("refreshes occupied seats when another mock member gets the same pair first", async (t) => {
  const page = await checkout(t);
  const first = page.getByRole("button", { name: /1호차 1A 창가 선택 가능/ });
  const second = page.getByRole("button", { name: /1호차 1B .*선택 가능/ });
  await first.click();
  await second.click();
  const competitor = await page.evaluate(async () => {
    const trial = await fetch("/api/member/auth/trial", { method: "POST", credentials: "omit" });
    const { accessToken } = await trial.json();
    const headers = { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" };
    const item = await fetch("/api/cart/items", { method: "POST", headers, body: JSON.stringify({
      kind: "TRANSPORT", selection: { tripId: "ktx-107", date: "2027-01-29", grade: "STANDARD", passengers: 2 },
    }) });
    const { id } = await item.json();
    const start = await fetch(`/api/cart/items/${id}/start`, { method: "POST", headers });
    const { reservationId } = await start.json();
    return (await fetch(`/api/transport/reservations/${reservationId}/seats`, {
      method: "PUT", headers, body: JSON.stringify({
        seats: [{ carNumber: 1, seatNumber: "1A" }, { carNumber: 1, seatNumber: "1B" }],
      }),
    })).status;
  });
  assert.equal(competitor, 200);
  await page.getByRole("button", { name: "좌석 확정하고 결제하기" }).click();
  await page.getByRole("alert").getByText(/다른 사람이 먼저 선택한 좌석이 있어요/).waitFor();
  await page.getByRole("button", { name: /1호차 1A 창가 다른 사람이 잡음/ }).waitFor();
  await page.getByRole("heading", { name: "다른 운행편" }).waitFor();
});


for (const [stage, name] of [["cart", "cart start"], ["seats", "seat hold"]]) {
  for (const eventId of [stage === "cart" ? "t08-route-review" : "t08-검토", undefined]) {
    test(`${name} uses the blocking holiday event ${eventId ? "from the error" : "only when provided"}`, async (t) => {
      const blocked = { stage, eventId };
      const page = stage === "cart" ? await transportCart(t, blocked) : await checkout(t, blocked);
      if (stage === "cart") await start(page);
      else {
        await page.getByRole("button", { name: /1호차 1A .*선택 가능/ }).click();
        await page.getByRole("button", { name: /1호차 1B .*선택 가능/ }).click();
        await page.getByRole("button", { name: "좌석 확정하고 결제하기" }).click();
      }
      await page.getByRole("alert").getByText("이 운행편은 명절 특별 예매에서만 예약할 수 있어요.").waitFor();
      const link = page.getByRole("link", { name: "명절 특별 예매 보기" });
      if (!eventId) {
        assert.equal(await link.count(), 0);
        return;
      }
      const firstEvent = page.waitForRequest((request) => request.method() === "GET" &&
        /^\/api\/holiday\/events\/[^/]+$/.test(new URL(request.url()).pathname));
      await link.click();
      assert.equal(new URL(page.url()).pathname, "/holiday/" + encodeURIComponent(eventId));
      assert.equal(new URL((await firstEvent).url()).pathname, "/api/holiday/events/" + encodeURIComponent(eventId));
    });
  }
}
