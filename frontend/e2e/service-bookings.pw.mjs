import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function signIn(page, path) {
  await page.goto(path);
  const delivery = page.waitForResponse((response) => response.url().endsWith("/member/auth/trial") && response.status() === 201);
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const { accessToken } = await (await delivery).json();
  return accessToken;
}

async function addStay(page, name, { checkIn, checkOut, guests, room = "basic" }) {
  const list = page.getByRole("complementary", { name: /주변 숙소/ });
  await list.getByRole("button", { name }).click();
  const detail = page.getByRole("complementary", { name: "목록", exact: true });
  await detail.getByRole("button", { name: /· \d+박$/ }).click();
  await detail.locator(".map-date-fields").getByLabel("체크인", { exact: true }).fill(checkIn);
  await detail.locator(".map-date-fields").getByLabel("체크아웃", { exact: true }).fill(checkOut);
  await detail.getByRole("button", { name: "날짜 선택 닫기" }).click();
  for (let count = 1; count < guests; count++) await detail.getByRole("button", { name: "인원 늘리기" }).click();
  await detail.getByLabel("객실", { exact: true }).selectOption(room);
  await detail.getByRole("button", { name: "일정에 담기", exact: true }).click();
  await detail.getByRole("button", { name: /담김/ }).waitFor();
  await detail.getByRole("button", { name: "목록", exact: true }).click();
}

async function captureMap(page, name) {
  await page.locator(".booking-map-outline").waitFor();
  if (process.env.TOURIST_E2E_CAPTURES) {
    await page.locator('.booking-map-base[data-map-ready="true"]').waitFor({ timeout: 8000 }).catch(() => {});
  }
  await capture(page, name);
}

test("cart compares nearby alternatives, replaces one item and shows the booking-start result", async (t) => {
  const { page } = await mockBrowser(t);
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00+09:00"));
  await signIn(page, "/cart");
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  await page.getByRole("link", { name: "Tourist 메인으로" }).click();
  await page.getByRole("button", { name: /해운대 82%/ }).click();
  await page.getByRole("button", { name: "숙소 목록" }).click();
  await addStay(page, /미포 해맞이 스테이/, { checkIn: "2026-12-24", checkOut: "2026-12-26", guests: 1, room: "view" });
  await addStay(page, /해운대 물결호텔/, { checkIn: "2026-12-26", checkOut: "2026-12-28", guests: 2 });
  await page.getByRole("button", { name: "교통편 검색" }).click();
  const transportPanel = page.getByRole("complementary", { name: /가는 교통편/ });
  await transportPanel.getByLabel("출발지", { exact: true }).fill("서울역");
  await transportPanel.getByRole("button", { name: "서울역", exact: true }).click();
  await transportPanel.getByLabel("도착지", { exact: true }).fill("부산역");
  await transportPanel.getByRole("button", { name: "부산역", exact: true }).click();
  await transportPanel.getByLabel("출발 날짜").fill("2026-12-25");
  await transportPanel.getByRole("button", { name: "검색", exact: true }).click();
  await transportPanel.getByRole("article").first().getByRole("button", { name: "일정에 담기", exact: true }).click();
  await transportPanel.getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("searchbox").fill("감천");
  await page.getByRole("button", { name: "부산 감천문화마을", exact: true }).click();
  await page.getByRole("button", { name: "숙소 목록" }).click();
  await addStay(page, /감천 지붕빛 스테이/, { checkIn: "2026-12-20", checkOut: "2026-12-21", guests: 1 });
  await page.getByRole("link", { name: "장바구니 4개" }).click();
  const sections = page.getByRole("article");
  await sections.first().waitFor();
  assert.match(await sections.first().innerText(), /이용 날짜가 지났어요/);
  await page.reload();
  await sections.first().waitFor();
  assert.equal(await sections.count(), 4);
  assert.equal(await sections.first().getByRole("button", { name: "예약하기" }).count(), 0);
  await page.getByText(/담을 때와 달라졌어요/).waitFor();
  await page.getByRole("switch", { name: /다음 예약 실패/ }).click();
  await capture(page, "a9-cart-demo-toggle");
  const lodging = sections.filter({ hasText: "미포 해맞이 스테이" });
  await lodging.getByRole("button", { name: "예약하기" }).click();
  await lodging.getByRole("heading", { name: "방금 마감됐어요" }).waitFor();
  const candidates = lodging.getByRole("button", { name: "이걸로 바꾸기" });
  assert.equal(await candidates.count(), 3);
  await candidates.nth(1).hover();
  await page.getByRole("figure", { name: "대안 비교 지도" }).waitFor();
  await captureMap(page, "a9-cart-fail-any-lodging");
  await candidates.first().click();
  await page.getByRole("status").filter({ hasText: "대안으로 바꿨어요" }).waitFor();
  await lodging.getByRole("button", { name: "예약하기" }).click();
  await page.getByRole("heading", { name: "예약을 시작할 수 있어요" }).waitFor();
  await page.getByRole("button", { name: "장바구니로 돌아가기" }).click();
  const transport = sections.filter({ hasText: "KTX 서울역" });
  await transport.getByRole("button", { name: "예약하기" }).click();
  await transport.getByRole("heading", { name: "방금 마감됐어요" }).waitFor();
  await transport.getByRole("button", { name: "이걸로 바꾸기" }).nth(1).hover();
  await page.getByRole("figure", { name: "대안 비교 지도" }).waitFor();
  await captureMap(page, "a9-cart-fail-any-transport");
  await sections.first().getByRole("button", { name: "빼기" }).click();
  await page.getByText("이용 날짜가 지났어요.").waitFor({ state: "hidden" });
});

test("reservations reflect cancellation, preserve refund details and open from a notification", async (t) => {
  const { page } = await mockBrowser(t);
  await page.clock.setFixedTime(new Date("2027-01-26T12:00:00+09:00"));
  await signIn(page, "/reservations");
  const listed = page.getByRole("article").filter({ hasText: "R-2291" });
  await listed.waitFor();
  await page.getByText("결제 확인 중", { exact: true }).waitFor();
  await page.getByText(/결제 결과가 확정되면 취소할 수 있어요/).waitFor();
  await page.getByRole("link", { name: "다시 찾기" }).waitFor();
  await capture(page, "a7-reservations-upcoming");
  await page.getByRole("tab", { name: /지난/ }).click();
  await page.getByRole("article").filter({ hasText: "R-2234" }).waitFor();
  await capture(page, "a7-reservations-past");
  await page.getByRole("tab", { name: /예정/ }).click();
  await listed.getByRole("link", { name: "상세 보기" }).click();
  await page.getByRole("heading", { name: "설 KTX 서울 → 부산" }).waitFor();
  await page.getByRole("figure", { name: "예약 위치 지도" }).waitFor();
  await captureMap(page, "a7-reservation-detail");
  await page.getByRole("button", { name: "예약 취소" }).click();
  const dialog = page.getByRole("dialog", { name: "예약을 취소할까요?" });
  await dialog.getByText("₩107,640", { exact: true }).waitFor();
  await capture(page, "a7-cancel-modal");
  await dialog.getByRole("button", { name: "예약 취소 확정" }).click();
  await page.getByText("취소됨", { exact: true }).waitFor();
  await capture(page, "a7-cancelled");
  const bell = page.getByRole("button", { name: /^알림/ });
  await bell.click();
  const notices = page.getByRole("region", { name: "알림 목록" });
  const cancelled = notices.getByRole("link", { name: /예약이 취소됐어요/ });
  await cancelled.waitFor();
  await capture(page, "a7-notifications");
  await cancelled.click();
  await page.waitForURL("/reservations/R-2291");
  await bell.click();
  await notices.getByRole("button", { name: "모두 읽음" }).click();
  await page.getByRole("button", { name: "알림", exact: true }).waitFor();
});
