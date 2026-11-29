import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { transportHandlers } from "../src/mocks/handlers/transport";

const { rail, bus } = vi.hoisted(() => ({
  rail: [[129.042143, 35.114787], [129.041798, 35.116144], [126.970946, 37.557629]],
  bus: [[129.095427, 35.283464], [129.095346, 35.283337], [127.00514, 37.506284]],
}));

vi.mock("../../collector/sample/route_shapes.geojson?raw", () => {
  const features = [
    { kind: "rail", from: "NAT014445", to: "NAT010000", coordinates: rail, approximate: false },
    { kind: "rail", from: "NAT010000", to: "NAT014445", coordinates: [rail[2], rail[0]], approximate: true },
    { kind: "bus", from: "NAEK700", to: "NAEK010", coordinates: bus, approximate: false },
    { kind: "bus", from: "NAEK010", to: "NAEK700", coordinates: [bus[2], bus[0]], approximate: true },
  ].map(({ kind, from, to, approximate, coordinates }) => ({
    type: "Feature",
    properties: { kind, from_station: from, to_station: to, approximate },
    geometry: { type: "LineString", coordinates },
  }));
  return { default: JSON.stringify({ type: "FeatureCollection", features }) };
});

const server = setupServer(...transportHandlers);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

const route = (id: string) => fetch("http://tourist.test/api/transport/routes/" + id);

it("reuses a stored shape in the opposite direction only for rail", async () => {
  const missingBus = await route("express-nopo");
  expect(missingBus.status).toBe(404);
  expect(await missingBus.json()).toMatchObject({ code: "ROUTE_NOT_FOUND" });

  const reverseRail = await route("seoul-busan");
  expect(reverseRail.status).toBe(200);
  expect(await reverseRail.json()).toEqual({
    id: "seoul-busan",
    approximate: false,
    geometry: { type: "LineString", coordinates: [rail[2], rail[1], rail[0]] },
  });

  for (const [id, coordinates] of [["busan-seoul", rail], ["nopo-express", bus]] as const) {
    const stored = await route(id);
    expect(stored.status).toBe(200);
    expect(await stored.json()).toEqual({
      id,
      approximate: false,
      geometry: { type: "LineString", coordinates },
    });
  }
});
