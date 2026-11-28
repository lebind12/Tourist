import { expect, it, vi } from "vitest";
import type { StyleSpecification } from "maplibre-gl";
import { clayStyle, loadTileStyle } from "../src/service/map/theme";

it("keeps the coastal colors above water and puts the clay sand above the basemap sand", () => {
  const base: StyleSpecification = { version: 8, sources: { openmaptiles: { type: "vector", tiles: [] } }, layers: [
    { id: "park", type: "fill", source: "openmaptiles", paint: { "fill-opacity": 0.7 } },
    { id: "water", type: "fill", source: "openmaptiles" },
    { id: "landcover_sand", type: "fill", source: "openmaptiles", paint: { "fill-color": "#f7efc3" } },
    { id: "label_city", type: "symbol", source: "openmaptiles" },
  ] };
  const scene = clayStyle(base, true);
  expect(scene.layers.find(({ id }) => id === "landcover_sand")?.paint).toMatchObject({ "fill-color": "#e8b674", "fill-opacity": 1 });
  expect(scene.layers.find(({ id }) => id === "park")?.paint).toMatchObject({ "fill-color": "#c8d99f", "fill-opacity": 1 });
  const order = scene.layers.map(({ id }) => id);
  expect(order.indexOf("tourist-coastal-depth")).toBeGreaterThan(order.indexOf("water"));
  expect(order.indexOf("tourist-coastal-foam")).toBeLessThan(order.indexOf("landcover_sand"));
  expect(clayStyle(base, false).terrain).toBeUndefined();
});

it("retries a failed style request and keeps its cached response independent of map instances", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ version: 8, layers: [] }))
    .mockResolvedValueOnce(Response.json({ version: 8, sources: {}, layers: [] }));
  vi.stubGlobal("fetch", request);
  try {
    const signal = new AbortController().signal;
    await expect(loadTileStyle(signal)).rejects.toThrow("Tile style unavailable");
    await expect(loadTileStyle(signal)).rejects.toThrow("Invalid tile style");
    const first = await loadTileStyle(signal);
    first.layers.push({ id: "background", type: "background" });
    expect((await loadTileStyle(signal)).layers).toEqual([]);
    expect(request).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllGlobals(); }
});
