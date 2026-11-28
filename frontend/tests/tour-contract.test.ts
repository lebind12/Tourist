import { fileURLToPath } from "node:url";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, it } from "vitest";

import { tourHandlers } from "../src/mocks/handlers/tour";
import { responseValidator } from "./contract";

const contract = fileURLToPath(new URL("../../contracts/tour.yaml", import.meta.url));
const attractions = "/tour/attractions";
const server = setupServer(...tourHandlers);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

async function check(path: string, template = path.split("?")[0], status = 200) {
  const response = await fetch(`http://localhost/api${path}`);
  const contentType = status === 200 ? "application/json" : "application/problem+json";
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")?.split(";")[0]).toBe(contentType);
  const validate = await responseValidator(contract, template, "get", String(status), contentType);
  const body: unknown = await response.json();
  expect(validate(body), JSON.stringify(validate.errors)).toBe(true);
  return body;
}

it("matches part of a name and returns a page of suggestions", async () => {
  const page = await check(`${attractions}?q=${encodeURIComponent("해운대해수")}&size=1`);
  expect(page).toMatchObject({ page: 0, size: 1, total: 1, items: [{ name: "해운대해수욕장" }] });
  expect(await check(`${attractions}?q=%25`)).toMatchObject({ total: 0, items: [] });
});

it("returns nearby pins and omits a missing forecast", async () => {
  const withForecast = await check(`${attractions}/1`, `${attractions}/{id}`);
  expect(withForecast).toHaveProperty("crowdForecast");
  expect(withForecast).toHaveProperty("nearbyAttractions");
  expect(withForecast).toHaveProperty("nearestStations");
  const withoutForecast = await check(`${attractions}/2`, `${attractions}/{id}`);
  expect(withoutForecast).not.toHaveProperty("crowdForecast");
  await check(`${attractions}/999999`, `${attractions}/{id}`, 404);
});

it("searches the viewport and orders rising and quiet recommendations", async () => {
  const params = "minLat=35.14&maxLat=35.17&minLng=129.14&maxLng=129.18&limit=1";
  expect(await check(`${attractions}/in-bounds?${params}`)).toMatchObject({
    items: [{ name: "해운대해수욕장" }],
  });
  const rising = await check("/tour/recommendations?kind=rising&limit=1");
  expect(rising).toMatchObject({ items: [{ name: "해운대해수욕장" }] });
  const quiet = await check("/tour/recommendations?kind=quiet&limit=1");
  expect(quiet).not.toEqual(rising);
  await check("/tour/recommendations?kind=popular", "/tour/recommendations", 400);
});

it("orders limited viewport results by distance to the center", async () => {
  const params = "minLat=35.15&maxLat=35.168312&minLng=129.15&maxLng=129.172006&limit=1";
  expect(await check(`${attractions}/in-bounds?${params}`)).toMatchObject({
    items: [{ name: "씨라이프부산아쿠아리움" }],
  });
});

it.each([
  [`${attractions}?size=0`, attractions],
  [`${attractions}?q=${"a".repeat(101)}`, attractions],
  [`${attractions}?q=%00`, attractions],
  [`${attractions}?area=%1F26`, attractions],
  [`${attractions}?sigungu=%C2%85350`, attractions],
  [`${attractions}?theme=%09`, attractions],
  [`${attractions}?theme=${"a".repeat(51)}`, attractions],
  ["/tour/recommendations?kind=rising%09", "/tour/recommendations"],
  [`${attractions}/in-bounds?minLat=37&maxLat=35&minLng=129&maxLng=130`, `${attractions}/in-bounds`],
  [`${attractions}/0`, `${attractions}/{id}`],
])("rejects invalid requests %s with a contract problem", async (path, template) => {
  expect(await check(path, template, 400)).toMatchObject({ code: "VALIDATION_FAILED" });
});
