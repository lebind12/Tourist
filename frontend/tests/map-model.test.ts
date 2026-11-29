import { expect, it } from "vitest";
import { seoulCalendarDay } from "../src/common/seoul-date";
import { cartKey, lodgingBounds, pinMode, viewportQuery, coincidentPoints, type MapPin } from "../src/service/map/model";

it("uses the approved zoom boundaries and limits the document-ordered viewport response", () => {
  expect([10.99, 11, 13.49, 13.5].map(pinMode)).toEqual(["tour", "cluster", "cluster", "detail"]);
  expect(viewportQuery([-188, -93, 190, 91])).toEqual({
    minLng: -180, minLat: -90, maxLng: 180, maxLat: 90, limit: 100,
  });
  expect(viewportQuery([182, 34, 185, 35])).toBeUndefined();
});

it("retains all accessible actions for separate properties at one coordinate", () => {
  const pins: MapPin[] = [
    { id: "stay-1", point: [129.2, 35.1], label: "숙소 1", kind: "stay", propertyId: "1" },
    { id: "stay-2", point: [129.2, 35.1], label: "숙소 2", kind: "stay", propertyId: "2" },
    { id: "route", point: [129.2, 35.2], label: "교통편", kind: "stop" },
  ];
  expect(coincidentPoints(pins).map(({ pins }) => pins.map(({ id }) => id))).toEqual([["stay-1", "stay-2"], ["route"]]);
});

it("treats a changed party size as the same booked item, matching the cart contract", () => {
  const selection = { lodgingId: "coast", roomId: "view", checkIn: "2026-12-24", checkOut: "2026-12-26", guests: 1 };
  const first = cartKey({ kind: "LODGING", selection });
  expect(first).toBe(cartKey({ kind: "LODGING", selection: { ...selection, guests: 3 } }));
  expect(first).not.toBe(cartKey({ kind: "LODGING", selection: { ...selection, roomId: "basic" } }));
});

it("keeps the lodging viewport centered within the two-degree contract on each axis", () => {
  expect(lodgingBounds([125, 34, 133, 35])).toBe("128.000000,34.000000,130.000000,35.000000");
  expect(lodgingBounds([127, 31, 129, 39])).toBe("127.000000,34.000000,129.000000,36.000000");
  expect(lodgingBounds([180, 34, 182, 35])).toBeUndefined();
});

it("changes the review eligibility calendar at midnight in Seoul", () => {
  expect(seoulCalendarDay(new Date("2026-11-29T14:59:59Z"))).toBe("2026-11-29");
  expect(seoulCalendarDay(new Date("2026-11-29T15:00:00Z"))).toBe("2026-11-30");
});
