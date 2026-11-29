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
    assert.equal(bounds.get("selection"), "distributed");
    for (const [parameter, includes] of [
      ["minLng", (value) => value <= 124], ["maxLng", (value) => value >= 132],
      ["minLat", (value) => value <= 33], ["maxLat", (value) => value >= 43.1],
    ]) {
      assert.ok(bounds.has(parameter) && includes(Number(bounds.get(parameter))), `${parameter}=${bounds.get(parameter)}`);
    }
  });
}

test("returns to nearest pins when zooming into a local view", async (t) => {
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
  assert.equal(new URL(localPins.url()).searchParams.has("selection"), false);
});
