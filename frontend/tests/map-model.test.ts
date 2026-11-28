import { expect, it } from "vitest";
import { cartKey, pinMode, viewportQuery, coincidentPoints, type MapPin } from "../src/service/map/model";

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
