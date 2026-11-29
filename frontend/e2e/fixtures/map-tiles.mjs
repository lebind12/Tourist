import { readFile } from "node:fs/promises";

export async function provideMapTiles(context, { live = Boolean(process.env.TOURIST_E2E_CAPTURES) } = {}) {
  if (live) return;
  const headers = { "Access-Control-Allow-Origin": "*" };
  const relief = await readFile(new URL("./flat-terrarium.png", import.meta.url));
  await context.route("https://tiles.openfreemap.org/styles/liberty", (route) => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: "background", type: "background" }] },
    headers,
  }));
  await context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**", (route) => route.fulfill({
    body: relief, contentType: "image/png", headers,
  }));
}
