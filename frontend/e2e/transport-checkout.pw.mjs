import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function checkout(t) {
  const { page } = await mockBrowser(t);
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
  await page.getByRole("article").filter({ hasText: /KTX 서울역.*부산역/ }).getByRole("button", { name: "예약하기" }).click();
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
