import assert from "node:assert/strict";
import { test } from "node:test";
import { provideMapTiles } from "./fixtures/map-tiles.mjs";
import { mockBrowser } from "./mock-browser.mjs";

const selectionResponse = (response) => response.ok() && new URL(response.url()).pathname.endsWith("/attractions/in-bounds");

for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 568 }, { width: 667, height: 375 }]) {
  test(`fits the peninsula at ${viewport.width}×${viewport.height}`, async (t) => {
    const { page, context } = await mockBrowser(t, { viewport, reducedMotion: "reduce" });
    await provideMapTiles(context);
    await page.goto("/");
    await page.getByRole("button", { name: /해운대 82%/ }).waitFor();
    assert.equal(await page.getByRole("region", { name: "여행 지도" }).count(), 0);

    const [pins] = await Promise.all([
      page.waitForResponse(selectionResponse),
      page.goto("/?view=nationwide"),
    ]);
    await page.getByRole("region", { name: "여행 지도" }).waitFor();
    await page.locator('[data-map-ready="true"]').waitFor({ timeout: 20_000 });
    const bounds = new URL(pins.url()).searchParams;
    assert.equal(bounds.get("selection"), "viewport");
    for (const [parameter, includes] of [
      ["minLng", (value) => value <= 124], ["maxLng", (value) => value >= 132],
      ["minLat", (value) => value <= 33], ["maxLat", (value) => value >= 43.1],
    ]) {
      assert.ok(bounds.has(parameter) && includes(Number(bounds.get(parameter))), `${parameter}=${bounds.get(parameter)}`);
    }
  });
}

test("keeps distributed sampling when zooming into a local view", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  await provideMapTiles(context);
  await page.goto("/?view=nationwide");
  await page.locator('[data-map-ready="true"]').waitFor({ timeout: 20_000 });
  const zoom = page.getByRole("button", { name: "지도 확대", exact: true });
  const [localPins] = await Promise.all([
    page.waitForResponse((response) => {
      if (!selectionResponse(response)) return false;
      const query = new URL(response.url()).searchParams;
      return Number(query.get("maxLat")) - Number(query.get("minLat")) < 2
        && Number(query.get("maxLng")) - Number(query.get("minLng")) < 2;
    }),
    (async () => {
      for (let i = 0; i < 4; i++) await zoom.press("Enter");
    })(),
  ]);
  assert.equal(new URL(localPins.url()).searchParams.get("selection"), "viewport");
});

for (const mobile of [false, true]) {
  test(`keeps map controls opaque and supports consecutive ${mobile ? "touch" : "keyboard"} searches`, async (t) => {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const { page, context } = await mockBrowser(t, { viewport, hasTouch: mobile, reducedMotion: "reduce" });
    await provideMapTiles(context);
    await page.goto("/?view=nationwide&camera=128.93,35.22,9.5");
    await page.locator('[data-map-ready="true"][data-zoom="9.50"]').waitFor();
    const input = page.getByRole("searchbox", { name: "관광지 검색" });
    assert.equal(await input.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
    }), true);
    assert.equal(await page.locator(".map-search form").evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(252, 250, 243)");
    await page.getByRole("button", { name: "지도 확대", exact: true }).press("Enter");
    await page.locator('[data-zoom="10.50"]').waitFor();
    const select = async (name) => {
      const option = page.locator(".map-options").getByRole("button", { name, exact: true });
      await option.waitFor();
      if (mobile) await option.tap();
      else {
        await input.press("ArrowDown");
        await input.press("Enter");
      }
      await page.locator(".map-attraction-toggle").getByText(name, { exact: true }).waitFor();
      await page.locator('[data-zoom="14.90"]').waitFor();
    };
    if (mobile) await input.tap();
    else await input.click();
    await input.fill("해운대해수욕장");
    await select("해운대해수욕장");
    const first = new URL(page.url());
    assert.equal(first.searchParams.get("attractionId"), "1");
    assert.equal(await input.inputValue(), "해운대해수욕장");

    await input.fill("");
    assert.equal(await input.inputValue(), "");
    assert.equal(new URL(page.url()).searchParams.get("attractionId"), "1");
    await input.fill("감천");
    await select("부산 감천문화마을");
    assert.equal(new URL(page.url()).searchParams.get("attractionId"), "2");

    await page.goBack();
    await page.locator(".map-attraction-toggle").getByText("해운대해수욕장", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "해운대해수욕장");
    await page.goBack();
    await page.locator('[data-zoom="10.50"]').waitFor();
    assert.equal(await input.inputValue(), "");
  });
}

test("opens the sample list of a named group and offers a closer look", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  await provideMapTiles(context);
  const [pins] = await Promise.all([
    page.waitForResponse(selectionResponse),
    page.goto("/?view=nationwide&camera=129.12,35.14,10"),
  ]);
  const { items } = await pins.json();
  const group = page.locator('.map-tour-marker[aria-expanded="false"]').first();
  await group.waitFor();
  const position = await group.getAttribute("data-point");
  const name = await group.getAttribute("title");
  assert.ok(items.some((item) => item.name === name && [item.lng, item.lat].join(",") === position));
  await group.click();
  const list = page.getByRole("complementary", { name: "표시된 주변 관광지" });
  await list.getByRole("button", { name, exact: true }).waitFor();
  assert.ok(await list.getByRole("listitem").count() > 1);
  await list.getByRole("button", { name: "이 주변 확대" }).click();
  await page.locator('[data-zoom="11.50"]').waitFor();
  assert.equal(await list.count(), 0);
});
