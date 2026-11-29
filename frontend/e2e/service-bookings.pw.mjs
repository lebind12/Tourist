import assert from "node:assert/strict";
import { test } from "node:test";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function bookingBrowser(t) {
  const browser = await mockBrowser(t, { reducedMotion: "reduce" });
  await provideMapTiles(browser.context);
  return browser;
}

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
  await page.getByRole("heading", { name: "객실 확정" }).waitFor();
  await page.getByRole("link", { name: "장바구니로 돌아가기" }).click();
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
  const { page } = await bookingBrowser(t);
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
  await page.getByRole("heading", { name: "예약 취소 완료" }).waitFor();
  await page.getByText("₩107,640", { exact: true }).waitFor();
  await capture(page, "a7-cancelled");
  await page.getByRole("dialog", { name: "예약 취소 완료" }).getByRole("button", { name: "닫기", exact: true }).click();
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

for (const { id, destination, path } of [
  { id: "R-2285", destination: "홈으로", path: "/" },
  { id: "R-2287", destination: "장바구니", path: "/cart" },
]) {
  test(`cancellation for ${id} opens ${path} without restoring the cancellable detail on Back`, async (t) => {
    const { page } = await bookingBrowser(t);
    if (id === "R-2285") await page.addInitScript(() => {
      const fetchRequest = window.fetch;
      const lists = new Map();
      window.fetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        const period = url.searchParams.get("period");
        if (!url.pathname.endsWith("/cart/reservations") || !period) return fetchRequest(input, options);
        if (lists.has(period)) return Response.json(lists.get(period));
        const response = await fetchRequest(input, options);
        if (response.ok) lists.set(period, await response.clone().json());
        return response;
      };
    });
    await signIn(page, "/reservations");
    const row = page.getByRole("article").filter({ hasText: id });
    await row.getByRole("link", { name: "상세 보기" }).click();
    const cancel = page.getByRole("button", { name: "예약 취소", exact: true });
    const completed = page.getByRole("dialog", { name: "예약 취소 완료" });

    await cancel.click();
    const dialog = page.getByRole("dialog", { name: "예약을 취소할까요?" });
    await dialog.getByText("예상 환불 금액", { exact: true }).last().waitFor();
    await dialog.getByRole("button", { name: "예약 유지" }).click();
    assert.equal(await completed.count(), 0);
    await capture(page, `${id}-before`);
    await cancel.click();

    let submits = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/cancellation")) submits++;
    });
    const outcome = page.waitForResponse((response) => response.url().endsWith("/cancellation"));
    await dialog.getByRole("button", { name: "예약 취소 확정" }).dblclick();
    const response = await outcome;
    assert.equal(response.status(), 200);
    const { quote, reservation } = await response.json();
    await completed.waitFor();
    await completed.getByText("₩" + quote.refundAmount.toLocaleString("ko-KR"), { exact: true }).last().waitFor();
    await completed.getByText(id, { exact: true }).waitFor();
    assert.ok(await completed.getByRole("link", { name: "장바구니", exact: true }).evaluate((link) => {
      const { backgroundColor, color } = getComputedStyle(link);
      return backgroundColor !== color;
    }));
    assert.equal(await cancel.count(), 0);
    await page.waitForURL("/reservations/" + id);
    await capture(page, `${id}-complete`);
    if (id === "R-2287") {
      const opened = page.context().waitForEvent("page");
      await completed.getByRole("link", { name: "교통편 다시 검색하기" }).click({ button: "middle" });
      const search = await opened;
      const panel = search.getByRole("complementary", { name: /가는 교통편/ });
      await panel.getByLabel("출발 날짜").waitFor();
      assert.equal(await panel.getByLabel("출발 날짜").inputValue(), reservation.selection.date);
      await capture(search, "cancellation-transport-search");
      await search.close();
    }
    await completed.getByRole("link", { name: destination, exact: true }).click();
    await page.waitForURL(path);
    await capture(page, `${id}-destination`);
    await page.goBack();
    await page.waitForURL("/reservations");
    await page.getByRole("tabpanel", { name: /예정/ }).getByRole("article").first().waitFor();
    assert.equal(await row.filter({ visible: true }).count(), 0);
    await page.getByRole("tab", { name: /지난/ }).click();
    await row.getByRole("link", { name: "상세 보기" }).click();
    await page.waitForURL("/reservations/" + id);
    await page.locator(".reservation-detail").getByText("취소됨", { exact: true }).waitFor();
    assert.equal(await cancel.count(), 0);
    assert.equal(submits, 1);
  });
}

test("a failed or unconfirmed cancellation keeps the confirmation open", async (t) => {
  const { page } = await bookingBrowser(t);
  await page.addInitScript(() => {
    const fetchRequest = window.fetch;
    let attempts = 0;
    window.fetch = async (input, options) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith("/cancellation")) return fetchRequest(input, options);
      attempts++;
      if (attempts === 1) {
        await new Promise((resolve) => { window.finishCancellation = resolve; });
        return Response.json({ code: "REFUND_FAILED" }, { status: 502 });
      }
      const reservation = await fetchRequest(new Request(url.replace(/\/cancellation$/, ""), { headers: input.headers }));
      const quote = await fetchRequest(new Request(url + "-quote", { headers: input.headers }));
      return Response.json({ reservation: await reservation.json(), quote: await quote.json() });
    };
  });
  await signIn(page, "/reservations/R-2285");
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "예약을 취소할까요?" });
  const confirm = dialog.getByRole("button", { name: "예약 취소 확정" });
  await confirm.click();
  await dialog.getByRole("status").filter({ hasText: "예약 취소 결과를 확인하고 있어요." }).waitFor();
  assert.equal(await confirm.isDisabled(), true);
  await page.waitForFunction(() => typeof window.finishCancellation === "function");
  await page.evaluate(() => window.finishCancellation());
  await dialog.getByRole("alert").filter({ hasText: "예약을 취소하지 못했어요." }).waitFor();
  await confirm.click();
  await dialog.getByRole("alert").filter({ hasText: "취소 결과를 확인하지 못했어요." }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "예약 취소 완료" }).count(), 0);
});

test("lodging cancellation links open distinct date and nearby searches", async (t) => {
  const { page } = await bookingBrowser(t);
  await page.clock.setFixedTime(new Date("2027-01-26T12:00:00+09:00"));
  await page.addInitScript(() => {
    const fetchRequest = window.fetch;
    let original;
    window.fetch = async (input, options) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith("/cart/reservations/R-2285")) return fetchRequest(input, options);
      if (original) return Response.json(original);
      const response = await fetchRequest(input, options);
      if (response.ok) original = await response.clone().json();
      return response;
    };
  });
  await signIn(page, "/reservations/R-2285");
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  await page.getByRole("button", { name: "예약 취소 확정" }).click();
  const receipt = page.getByRole("dialog", { name: "예약 취소 완료" });
  const opened = page.context().waitForEvent("page");
  await receipt.getByRole("link", { name: "주변 숙소 보기" }).click({ button: "middle" });
  const nearby = await opened;
  const results = nearby.getByRole("complementary", { name: /주변 숙소/ });
  await results.getByRole("button", { name: /미포 해맞이 스테이/ }).waitFor();
  await results.getByRole("button", { name: /01\/29–01\/31/ }).waitFor();
  await capture(nearby, "cancellation-nearby-stays");
  await nearby.close();
  await receipt.getByRole("link", { name: "날짜 바꿔 다시 찾기" }).click();
  const detail = page.getByRole("complementary", { name: "목록", exact: true });
  await detail.getByRole("heading", { name: "해운대 물결호텔" }).waitFor();
  const dates = detail.locator(".map-date-fields:visible");
  const checkIn = dates.getByLabel("체크인", { exact: true });
  const checkOut = dates.getByLabel("체크아웃", { exact: true });
  assert.equal(await checkIn.inputValue(), "2027-01-29");
  assert.equal(await checkOut.inputValue(), "2027-01-31");
  await checkIn.fill("2027-02-01");
  assert.equal(await checkOut.inputValue(), "2027-02-03");
  await capture(page, "cancellation-new-dates");
  await page.goBack();
  await page.getByText("취소됨", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "예약 취소", exact: true }).count(), 0);
});

test("a lodging receipt without dates or location opens an editable general stay search", async (t) => {
  const { page } = await bookingBrowser(t);
  await page.addInitScript(() => {
    const fetchRequest = window.fetch;
    window.fetch = async (input, options) => {
      const response = await fetchRequest(input, options);
      const url = input instanceof Request ? input.url : String(input);
      if (!(url.endsWith("/cancellation") || url.endsWith("/cart/reservations/R-2285")) || !response.ok) return response;
      const result = await response.json();
      const reservation = result.reservation ?? result;
      delete reservation.selection;
      delete reservation.point;
      delete reservation.startsAt;
      delete reservation.endsAt;
      return Response.json(result);
    };
  });
  await signIn(page, "/reservations/R-2285");
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  await page.getByRole("button", { name: "예약 취소 확정" }).click();
  const receipt = page.getByRole("dialog", { name: "예약 취소 완료" });
  await receipt.getByRole("link", { name: "날짜 바꿔 다시 찾기" }).click();
  const stays = page.getByRole("complementary", { name: /주변 숙소/ });
  const checkIn = stays.getByLabel("체크인", { exact: true });
  await checkIn.waitFor();
  assert.equal(await checkIn.inputValue(), "");
  await checkIn.fill("2027-02-01");
  assert.equal(await stays.getByLabel("체크아웃", { exact: true }).inputValue(), "2027-02-03");
  await page.goBack();
  await page.getByRole("link", { name: "내 예약으로" }).click();
  await page.getByRole("tab", { name: /지난/ }).click();
  await page.getByRole("article").filter({ hasText: "R-2285" }).getByText("취소됨", { exact: true }).waitFor();
});

for (const responsePending of [false, true]) {
  test(`direct account change hides the previous reservation and ${responsePending ? "pending" : "complete"} receipt`, async (t) => {
    const { page } = await bookingBrowser(t);
    await page.addInitScript(({ responsePending }) => {
      const fetchRequest = window.fetch;
      window.fetch = async (input, options) => {
        const url = input instanceof Request ? input.url : String(input);
        const isDetail = url.endsWith("/cart/reservations/R-2285");
        const isCancel = url.endsWith("/cart/reservations/R-2285/cancellation");
        const secondMember = input instanceof Request && input.headers.get("Authorization") === window.otherAuthorization;
        if (isDetail && secondMember) await new Promise((resolve) => { window.releaseDetail = resolve; });
        const response = await fetchRequest(input, options);
        if (!response.ok || (!isDetail && !isCancel)) return response;
        if (isCancel && responsePending) await new Promise((resolve) => { window.releaseCancellation = resolve; });
        const result = await response.json();
        (isDetail ? result : result.reservation).title = secondMember ? "두 번째 회원의 숙소" : "첫 번째 회원의 숙소";
        return Response.json(result, { status: response.status });
      };
    }, { responsePending });
    await signIn(page, "/reservations/R-2285");
    await page.getByRole("heading", { name: "첫 번째 회원의 숙소" }).waitFor();
    await page.getByRole("button", { name: "예약 취소", exact: true }).click();
    await page.getByRole("button", { name: "예약 취소 확정" }).click();
    const receipt = page.getByRole("dialog", { name: "예약 취소 완료" });
    if (responsePending) await page.waitForFunction(() => Boolean(window.releaseCancellation));
    else await receipt.waitFor();

    await page.evaluate(async () => {
      const next = await (await fetch("/api/member/auth/trial", { method: "POST" })).json();
      next.member = { ...next.member, kind: "regular", displayName: "다른 회원" };
      window.otherAuthorization = "Bearer " + next.accessToken;
      window.exposedPreviousBooking = false;
      const observer = new MutationObserver(() => {
        if (document.querySelector(".service-account-trigger")?.textContent.includes("다른 회원님")
          && document.querySelector("main")?.textContent.includes("첫 번째 회원의 숙소")) window.exposedPreviousBooking = true;
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      const channel = new BroadcastChannel("tourist-auth");
      channel.postMessage({ kind: "session", session: next });
      channel.close();
    });
    await page.waitForFunction(() => document.querySelector(".service-account-trigger")?.textContent.includes("다른 회원님"));
    assert.equal(await page.getByText("첫 번째 회원의 숙소", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.waitForFunction(() => Boolean(window.releaseDetail));
    await page.evaluate(() => {
      window.releaseDetail();
      window.releaseCancellation?.();
    });
    await page.getByRole("heading", { name: "두 번째 회원의 숙소" }).waitFor();
    await page.getByRole("button", { name: "예약 취소", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.exposedPreviousBooking), false);
    assert.equal(await receipt.count(), 0);
  });
}
