import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function openCart(t, demo = "") {
  const { page } = await mockBrowser(t);
  await page.clock.install({ time: new Date("2027-01-26T12:00:00+09:00") });
  await page.goto("/cart" + demo);
  const trial = page.waitForResponse((response) => response.url().endsWith("/member/auth/trial") && response.status() === 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const { accessToken } = await (await trial).json();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  const statuses = await page.evaluate(async (token) => {
    const results = [];
    for (const [lodgingId, roomId] of [["coast", "view"], ["sunrise", "basic"]]) {
      const response = await fetch("/api/cart/items", {
        method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "LODGING", selection: {
          lodgingId, roomId, checkIn: "2027-01-29", checkOut: "2027-01-31", guests: 2,
        } }),
      });
      results.push(response.status);
    }
    return results;
  }, accessToken);
  assert.deepEqual(statuses, [201, 201]);
  await page.reload();
  return page;
}

async function start(page) {
  await page.getByRole("article").filter({ hasText: "해운대 물결호텔" }).getByRole("button", { name: "예약하기" }).click();
  await page.getByRole("heading", { name: "객실 확정" }).waitFor();
  await page.getByRole("navigation", { name: "예약 진행 단계" }).getByText("객실 확정", { exact: true }).waitFor();
}

async function prepare(page) {
  await page.getByLabel("투숙자 이름").fill("홍길동");
  await page.getByRole("button", { name: "결제로 계속" }).click();
  await page.getByRole("heading", { name: "결제", exact: true }).waitFor();
  await page.getByRole("button", { name: "테스트 결제창 열기" }).and(page.locator(":enabled")).waitFor();
}

async function pay(page, outcome) {
  await page.getByRole("button", { name: "테스트 결제창 열기" }).click();
  const dialog = page.getByRole("dialog", { name: "테스트 결제" });
  await dialog.waitFor();
  if (outcome) await dialog.getByLabel("결제 결과").selectOption(outcome);
  if (!outcome) await capture(page, "payment-window");
  await dialog.getByRole("button", { name: "결제 요청" }).click();
}

test("confirms the room, retains its state on reload, pays and continues with the remaining cart item", async (t) => {
  const page = await openCart(t);
  await page.getByRole("article").first().waitFor();
  await capture(page, "cart");
  await start(page);
  await page.reload();
  await page.getByRole("heading", { name: "객실 확정" }).waitFor();
  await capture(page, "room-confirmation");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(page, "room-confirmation-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await capture(page, "payment");
  await pay(page);
  await page.getByRole("heading", { name: "예약 완료" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "예약 완료" }).waitFor();
  const details = page.getByRole("link", { name: "내 예약 보기" });
  await details.waitFor();
  await capture(page, "booking-complete");
  await details.click();
  await page.getByRole("heading", { name: /해운대 물결호텔/ }).waitFor();
  await page.goBack();
  await page.getByRole("link", { name: "다음 항목 예약하기" }).click();
  await page.getByRole("article").getByText(/미포 해맞이 스테이/).waitFor();
  assert.equal(await page.getByRole("article").count(), 1);
});

test("keeps a declined payment retryable and checks an unknown result until it settles", async (t) => {
  const page = await openCart(t);
  await start(page);
  await prepare(page);
  await pay(page, "declined");
  await page.getByRole("alert").filter({ hasText: /결제가 거절됐어요/ }).waitFor();
  await capture(page, "payment-declined");
  await pay(page, "unknown");
  await page.getByRole("heading", { name: "결제 확인 중" }).waitFor();
  await page.getByText("결제 결과를 확인하고 있어요. 자리는 유지돼요").waitFor();
  await capture(page, "payment-checking");
  await page.reload();
  await page.getByRole("heading", { name: "결제 확인 중" }).waitFor();
  await page.clock.fastForward(9000);
  await page.getByRole("heading", { name: "예약 완료" }).waitFor();
});

test("warns during the last minute and shows how to search again after the hold expires", async (t) => {
  const page = await openCart(t, "?demo=short-hold");
  await start(page);
  await page.getByText(/1분도 남지 않았어요/).waitFor();
  await capture(page, "hold-warning");
  await page.clock.fastForward(22000);
  await page.getByRole("heading", { name: "홀드 만료" }).waitFor();
  await page.getByRole("link", { name: "다시 찾기" }).waitFor();
  await capture(page, "hold-expired");
});

test("honors Retry-After and retries booking start automatically", async (t) => {
  const page = await openCart(t);
  await page.getByLabel("다음 숙소 예약 시연").selectOption("busy-once");
  const response = page.waitForResponse((result) => result.url().includes("/start?demo=busy-once") && result.status() === 429);
  await page.getByRole("article").filter({ hasText: "해운대 물결호텔" }).getByRole("button", { name: "예약하기" }).click();
  assert.equal((await response).headers()["retry-after"], "5");
  await page.getByRole("heading", { name: "예약 요청이 몰리고 있어요" }).waitFor();
  await capture(page, "booking-retry");
  await page.clock.fastForward(5500);
  await page.getByRole("heading", { name: "객실 확정" }).waitFor();
});
