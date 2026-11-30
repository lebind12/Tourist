import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function mapBrowser(t, options) {
  const browser = await mockBrowser(t, options);
  await provideMapTiles(browser.context);
  return browser;
}

async function captureMap(page, name) {
  if (!process.env.TOURIST_E2E_CAPTURES) return;
  await page.locator('[data-map-idle="true"]').waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => {
    const photo = document.querySelector(".ui-gallery img");
    return !photo || photo.complete && photo.naturalWidth > 0;
  });
  await capture(page, name);
}

test("draws saved rail and road paths in their travel direction and shows uncovered stops", async (t) => {
  const { page } = await mapBrowser(t, { reducedMotion: "reduce" });
  const { features } = JSON.parse(await readFile(new URL("../../collector/sample/route_shapes.geojson", import.meta.url), "utf8"));
  await page.goto("/?q=해운대해수욕장");
  await page.getByRole("button", { name: "교통편 검색" }).click();
  const panel = page.getByRole("complementary", { name: /가는 교통편/ });

  async function search(from, to) {
    for (const [label, stop] of [["출발지", from], ["도착지", to]]) {
      await panel.getByLabel(label, { exact: true }).fill(stop);
      await panel.getByRole("button", { name: stop, exact: true }).click();
    }
    await panel.getByLabel("출발 날짜").fill("2027-01-04");
    const trips = page.waitForResponse((response) => response.url().includes("/transport/trips?"));
    const route = page.waitForResponse((response) => response.url().includes("/transport/routes/"));
    await panel.getByRole("button", { name: "검색", exact: true }).click();
    const { items } = await (await trips).json();
    const response = await route;
    assert.equal(new URL(response.url()).pathname.split("/").at(-1), items[0].routeId);
    return response;
  }

  for (const [from, to, source, destination, legend] of [
    ["서울역", "부산역", "NAT010000", "NAT014445", "철도망 기준 경로"],
    ["부산역", "서울역", "NAT014445", "NAT010000", "철도망 기준 경로"],
    ["서울고속버스터미널", "부산종합버스터미널", "NAEK010", "NAEK700", "도로망 기준 경로"],
    ["부산종합버스터미널", "서울고속버스터미널", "NAEK700", "NAEK010", "도로망 기준 경로"],
  ]) {
    const response = await search(from, to);
    assert.equal(response.status(), 200);
    const { approximate, geometry } = await response.json();
    const saved = features.find(({ properties }) => properties.from_station === source && properties.to_station === destination);
    assert.equal(approximate, false);
    assert.ok(geometry.coordinates.length > 2);
    assert.deepEqual(geometry, saved.geometry);
    await page.getByText(legend, { exact: true }).waitFor();
    await page.locator('[data-route="active"]').waitFor();
  }

  assert.equal((await search("용산역", "광주송정역")).status(), 404);
  await page.getByText("용산역 → 광주송정역 · 경로 데이터 없음", { exact: true }).waitFor();
  await page.locator('[data-route="none"]').waitFor();
  await page.locator(".map-viewport").getByRole("button", { name: "용산역", exact: true }).waitFor();
  await page.locator(".map-viewport").getByRole("button", { name: "광주송정역", exact: true }).waitFor();
  await panel.getByText(/잔여 8석/).waitFor();
});

test("searches the map, explores lodging, adds both kinds of items, and changes attractions", async (t) => {
  const { page } = await mapBrowser(t);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00+09:00"));
  await page.goto("/");
  await page.getByRole("button", { name: /해운대 82%/ }).press("Enter");
  await page.getByRole("button", { name: /체험 계정으로/ }).press("Enter");
  const map = page.getByRole("region", { name: "여행 지도" });
  await map.waitFor();
  await page.locator(".map-attraction-toggle").filter({ hasText: "해운대해수욕장" }).waitFor();
  await page.locator('[data-map-ready="true"][data-zoom="14.90"]').waitFor();
  assert.equal(await page.getByRole("link", { name: /^장바구니/ }).count(), 0);
  if (process.env.TOURIST_E2E_CAPTURES) {
    await captureMap(page, "a5-map-near");
    async function zoom(direction, levels) {
      const control = page.getByRole("button", { name: "지도 " + direction, exact: true });
      for (const value of levels) {
        await control.press("Enter");
        await page.locator(`[data-zoom="${value}"]`).waitFor();
      }
    }
    await zoom("축소", ["13.90", "12.90"]);
    await captureMap(page, "a5-map-mid-clusters");
    await zoom("축소", ["11.90", "10.90"]);
    await captureMap(page, "a5-map-far");
    await zoom("확대", ["11.90", "12.90", "13.90", "14.90"]);
  }
  await page.mouse.move(3, 450);
  await captureMap(page, "a8-edge-hover");
  await page.getByRole("button", { name: "숙소 목록" }).press("Enter");
  const lodging = page.getByRole("complementary", { name: /주변 숙소/ });
  await lodging.getByRole("button", { name: /해운대 물결호텔/ }).waitFor();
  await page.waitForFunction(() => {
    const panel = document.querySelector('.ui-panel[data-side="right"]');
    return panel && Math.abs(panel.getBoundingClientRect().right - (innerWidth - 18)) < 1;
  });
  await captureMap(page, "a9-list-card-layout");
  await lodging.getByRole("button", { name: "체크인·체크아웃", exact: true }).click();
  await lodging.getByLabel("체크인", { exact: true }).fill("2026-12-24");
  await lodging.getByRole("button", { name: "날짜 선택 닫기", exact: true }).click();
  await lodging.getByRole("button", { name: /해운대 물결호텔.*2박 총액/ }).waitFor();
  await captureMap(page, "a9-list-card-layout-dates");
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.ok() && url.pathname.endsWith("/lodging/properties") && url.searchParams.get("type") === "HOTEL";
  });
  await lodging.getByRole("button", { name: "호텔", exact: true }).press("Enter");
  const { total } = await (await filtered).json();
  await lodging.getByText(`숙소 ${total}곳`, { exact: true }).waitFor();
  await lodging.getByRole("button", { name: /해운대 물결호텔/ }).press("Enter");
  const details = page.getByRole("tablist", { name: "숙소 상세" });
  await details.waitFor();
  await page.getByRole("button", { name: "다음 사진" }).click();
  await captureMap(page, "a9-photo-slider");
  await page.getByRole("button", { name: "이전 사진" }).click();
  await captureMap(page, "a9-detail-info");
  await details.getByRole("tab", { name: "리뷰" }).click();
  await page.getByText(/Tourist 데모/).waitFor();
  await captureMap(page, "a9-detail-reviews");
  await details.getByRole("tab", { name: "체크인" }).click();
  await captureMap(page, "a9-detail-checkin");
  const addStay = page.getByRole("button", { name: "일정에 담기", exact: true });
  await addStay.press("Enter");
  await page.getByRole("button", { name: /담김/ }).and(page.locator(":focus")).waitFor();
  await page.getByRole("link", { name: "장바구니 1개" }).waitFor();
  await page.getByRole("button", { name: /담김/ }).click();
  await addStay.waitFor();
  await page.getByRole("link", { name: "장바구니 1개" }).waitFor({ state: "hidden" });
  await addStay.click();
  await page.getByRole("link", { name: "장바구니 1개" }).waitFor();
  await page.getByRole("button", { name: "교통편 검색" }).click();
  const transport = page.getByRole("complementary", { name: /가는 교통편/ });
  await transport.getByLabel("출발지", { exact: true }).fill("서울");
  await transport.getByRole("button", { name: "서울역", exact: true }).click();
  await transport.getByLabel("도착지", { exact: true }).fill("부산역");
  await transport.getByRole("button", { name: "부산역", exact: true }).click();
  await transport.getByLabel("출발 날짜").fill("2026-12-25");
  const viewportPins = page.waitForResponse((response) => response.url().includes("/tour/attractions/in-bounds?") && response.ok());
  const resultSet = page.waitForResponse((response) => response.url().includes("/transport/trips?") && response.ok());
  await transport.getByRole("button", { name: "검색", exact: true }).click();
  await resultSet;
  await transport.getByText(/잔여 8석/).waitFor();
  await page.locator('[data-route="active"]').waitFor();
  await page.waitForFunction(() => Number(document.querySelector(".map-viewport")?.dataset.zoom) < 11);
  const bounds = new URL((await viewportPins).url()).searchParams;
  assert.equal(bounds.get("limit"), "500");
  assert.equal(bounds.get("selection"), "viewport");
  assert.ok(Number(bounds.get("minLat")) < Number(bounds.get("maxLat")));
  await transport.getByRole("article").first().hover();
  await captureMap(page, "a8-both-panels");
  await page.getByRole("complementary", { name: "목록", exact: true }).getByRole("button", { name: "닫기", exact: true }).click();
  const shiftedRoute = page.waitForResponse((response) => response.url().includes("/transport/routes/") && response.ok());
  await transport.getByRole("button", { name: "검색", exact: true }).click();
  await shiftedRoute;
  if (process.env.TOURIST_E2E_CAPTURES) {
    await page.locator('[data-map-idle="false"]').waitFor();
    await captureMap(page, "a8-left-transport");
  }
  await transport.getByRole("button", { name: "일정에 담기", exact: true }).first().click();
  await page.getByRole("link", { name: "장바구니 2개" }).waitFor();
  await transport.getByRole("button", { name: "닫기", exact: true }).click();
  await page.locator('[data-zoom="14.90"]').waitFor();
  const query = page.getByRole("searchbox", { name: "관광지 검색" });
  await query.fill("감천");
  await page.getByRole("button", { name: "부산 감천문화마을", exact: true }).click();
  await page.locator(".map-attraction-toggle").filter({ hasText: "부산 감천문화마을" }).waitFor();
  assert.equal(await query.inputValue(), "부산 감천문화마을");
  await captureMap(page, "a5-gamcheon");
  await page.getByRole("button", { name: "숙소 목록" }).click();
  await lodging.getByRole("button", { name: /감천 지붕빛/ }).click();
  await addStay.click();
  await page.getByRole("link", { name: "장바구니 3개" }).press("Enter");
  const articles = page.getByRole("article");
  await articles.filter({ hasText: "감천 지붕빛" }).waitFor();
  assert.equal(await articles.count(), 3);
  await page.reload();
  await articles.filter({ hasText: "해운대 물결호텔" }).waitFor();
  assert.equal(await articles.count(), 3);
  assert.deepEqual(pageErrors, []);
});

test("honors reduced motion and opens exact-position choices from the keyboard", async (t) => {
  const { page } = await mapBrowser(t, { reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00+09:00"));
  await page.goto("/");
  await page.getByRole("button", { name: /해운대 82%/ }).click();
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const clustered = page.getByRole("button", { name: "같은 위치 3곳" });
  await clustered.press("Enter");
  const popover = page.locator(".map-pin-popover");
  await popover.getByRole("button", { name: /해운대 모래정원/ }).waitFor();
  await captureMap(page, "a5-cluster-popover");
  await page.keyboard.press("Escape");
  await popover.waitFor({ state: "hidden" });
  const edge = page.getByRole("button", { name: "교통편 검색" });
  await edge.press("Enter");
  const transport = page.getByRole("complementary", { name: /가는 교통편/ });
  assert.equal(await transport.getAttribute("data-motion"), "instant");
  assert.equal(await transport.getByLabel("출발지", { exact: true }).inputValue(), "");
  assert.equal(await transport.getByLabel("도착지", { exact: true }).inputValue(), "");
  await transport.getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("button", { name: "숙소 목록" }).click();
  await page.getByRole("complementary", { name: /주변 숙소/ }).getByRole("button", { name: /해운대 물결호텔/ }).click();
  await page.getByRole("button", { name: "일정에 담기", exact: true }).click();
  await page.getByRole("link", { name: "장바구니 1개" }).waitFor();
  assert.equal(await page.locator(".map-cart-flight").count(), 0);
});

test("completed-stay reviews persist and generated ratings stay out of the average", async (t) => {
  const { page } = await mapBrowser(t, { reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00+09:00"));
  await page.goto("/");
  await page.getByRole("button", { name: /해운대 82%/ }).click();
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  const review = page.getByRole("tabpanel", { name: "리뷰" });
  async function showReviews() {
    await page.getByRole("button", { name: "숙소 목록" }).click();
    await page.getByRole("complementary", { name: /주변 숙소/ }).getByRole("button", { name: /해운대 물결호텔/ }).click();
    await page.getByRole("tab", { name: "리뷰" }).click();
  }
  await showReviews();
  await review.getByText("등록된 실제 리뷰가 아직 없어요").waitFor();
  await review.getByText("데모용 생성 리뷰", { exact: true }).waitFor();
  await review.getByRole("button", { name: "리뷰 쓰기" }).click();
  await review.getByLabel("이용 완료 예약", { exact: true }).selectOption("R-2234");
  await review.getByLabel("별점", { exact: true }).selectOption("5");
  await review.getByLabel("리뷰 내용", { exact: true }).fill("해변이 가까웠어요.");
  await review.getByRole("button", { name: "리뷰 등록" }).click();
  await review.getByText("평균 5.0 · 1개", { exact: true }).waitFor();
  await page.reload();
  await showReviews();
  await review.getByText("해변이 가까웠어요.", { exact: true }).waitFor();
  await review.getByText("평균 5.0 · 1개", { exact: true }).waitFor();
});

test("returns focus from animated panels to the edge trigger, list card and surviving map control", async (t) => {
  const { page } = await mapBrowser(t, { reducedMotion: "no-preference" });
  await page.goto("/?q=해운대해수욕장");
  const edge = page.getByRole("button", { name: "교통편 검색", exact: true });
  await page.getByRole("button", { name: "숙소 목록", exact: true }).focus();
  await page.keyboard.press("Tab");
  await edge.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  const left = page.getByRole("complementary", { name: /가는 교통편/ });
  await left.locator("h2:focus").waitFor();
  assert.equal(await left.getAttribute("data-motion"), "animated");
  await page.keyboard.press("Escape");
  await edge.and(page.locator(":focus")).waitFor();
  const opener = page.getByRole("button", { name: "숙소 목록", exact: true });
  await opener.press("Enter");
  const right = page.getByRole("complementary", { name: /주변 숙소/ });
  await right.locator("h2:focus").waitFor();
  const initial = await right.elementHandle();
  const card = right.getByRole("button", { name: /해운대 물결호텔/ });
  await card.press("Enter");
  const detail = page.getByRole("complementary", { name: "목록", exact: true });
  await detail.locator("h2:focus").waitFor();
  assert.equal(await detail.evaluate((node, same) => node === same, initial), true);
  await detail.getByRole("button", { name: "목록", exact: true }).press("Enter");
  await card.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await opener.and(page.locator(":focus")).waitFor();

  const coordinate = page.getByRole("button", { name: "같은 위치 3곳" });
  await coordinate.press("Enter");
  await page.locator(".map-pin-popover").getByRole("button", { name: /해운대 모래정원/ }).press("Enter");
  await detail.locator("h2:focus").waitFor();
  await page.keyboard.press("Escape");
  await coordinate.and(page.locator(":focus")).waitFor();

  await coordinate.press("Enter");
  await page.locator(".map-pin-popover").getByRole("button", { name: /해운대 모래정원/ }).press("Enter");
  await detail.locator("h2:focus").waitFor();
  const zoomOut = page.getByRole("button", { name: "지도 축소", exact: true });
  await zoomOut.click();
  await zoomOut.click();
  await coordinate.waitFor({ state: "hidden" });
  await detail.getByRole("heading", { name: "목록", exact: true }).press("Escape");
  await opener.and(page.locator(":focus")).waitFor();
  await opener.press("Enter");
  await card.press("Enter");
  await detail.getByRole("tab", { name: "리뷰" }).press("Enter");
  const writeReview = detail.getByRole("button", { name: "리뷰 쓰기", exact: true });
  await writeReview.press("Enter");
  await page.getByRole("dialog").locator("input:focus").waitFor();
  await page.keyboard.press("Escape");
  await writeReview.and(page.locator(":focus")).waitFor();
});

test("announces DEM tile failures once while map actions remain usable", async (t) => {
  const { page, context } = await mapBrowser(t, { reducedMotion: "reduce" });
  let failedTiles = 0;
  await context.route(/elevation-tiles-prod\/terrarium\//, (tile) => {
    failedTiles++;
    return tile.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto("/?q=해운대해수욕장");
  const warning = page.getByText("일부 지도 타일 또는 지형을 불러오지 못했어요.", { exact: true });
  await warning.waitFor().catch((error) => { throw new Error("Intercepted DEM tiles: " + failedTiles, { cause: error }); });
  assert.ok(failedTiles > 0);
  const opener = page.getByRole("button", { name: "숙소 목록", exact: true });
  await opener.press("Enter");
  await page.getByRole("complementary", { name: /주변 숙소/ }).getByRole("button", { name: /해운대 물결호텔/ }).waitFor();
  assert.equal(await warning.count(), 1);
});

test("keeps the selected attraction tappable beside a rail route across mobile rotation", async (t) => {
  const portrait = { width: 390, height: 844 };
  const { page } = await mapBrowser(t, { viewport: portrait, hasTouch: true, reducedMotion: "reduce" });
  await page.goto("/?q=해운대해수욕장");
  const selected = page.locator('.map-tour-marker[data-selected="true"]');
  await selected.waitFor();
  const coordinates = await selected.getAttribute("data-point");
  const opener = page.getByRole("button", { name: "교통편 검색", exact: true });
  const panel = page.getByRole("complementary", { name: /가는 교통편/ });
  const touchable = async () => {
    await page.waitForFunction(() => {
      const node = document.querySelector('.map-tour-marker[data-selected="true"]');
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }, undefined, { timeout: 5000 });
    assert.equal(await selected.getAttribute("data-point"), coordinates);
    assert.ok(await page.locator(".map-tour-marker").count() <= 20);
  };
  const search = async () => {
    await opener.tap();
    for (const [label, stop] of [["출발지", "서울역"], ["도착지", "부산역"]]) {
      await panel.getByLabel(label, { exact: true }).fill(stop);
      await panel.getByRole("button", { name: stop, exact: true }).tap();
    }
    await panel.getByLabel("출발 날짜").fill("2026-12-01");
    await panel.getByRole("button", { name: "검색", exact: true }).tap();
    await page.locator('[data-route="active"]').waitFor();
    await page.waitForFunction(() => Number(document.querySelector(".map-viewport")?.dataset.zoom) < 13);
  };
  await search();
  await touchable();
  await page.setViewportSize({ width: 844, height: 390 });
  await touchable();
  assert.equal(await panel.getByLabel("출발지", { exact: true }).inputValue(), "서울역");
  await page.setViewportSize(portrait);
  await touchable();
  await panel.getByRole("button", { name: "닫기", exact: true }).tap();
  await touchable();
  await search();
  await selected.tap();
  await panel.waitFor({ state: "hidden" });
  await page.locator(".map-attraction-toggle").getByText("해운대해수욕장", { exact: true }).waitFor();
});
