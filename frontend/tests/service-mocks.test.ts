import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { components } from "../src/api/schema";
import { cartHandlers, resetCartMock } from "../src/mocks/handlers/cart";
import { lodgingHandlers, resetLodgingMock } from "../src/mocks/handlers/lodging";
import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";
import { transportHandlers } from "../src/mocks/handlers/transport";
import { call, expectContractCoverage, trial } from "./t02-contract";

type Schemas = components["schemas"];
const server = setupServer(...memberAuthHandlers, ...lodgingHandlers, ...transportHandlers, ...cartHandlers);
const stay = { lodgingId: "coast", roomId: "basic", checkIn: "2027-01-29", checkOut: "2027-01-31", guests: 2 };
const ride = { tripId: "ktx-101", date: "2027-01-29", grade: "STANDARD", passengers: 2 };
const reviewPath = "/lodging/properties/{lodgingId}/reviews";
const reviewUrl = "/lodging/properties/coast/reviews";

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(async () => {
  vi.setSystemTime(new Date("2027-01-26T12:00:00+09:00"));
  await resetMemberAuthMock();
  resetCartMock();
  resetLodgingMock();
});
afterAll(async () => {
  vi.useRealTimers();
  server.close();
  await expectContractCoverage(["cart", "lodging", "transport"]);
});

it("filters, pages and prices lodging by location, room capacity and dates", async () => {
  const path = "/lodging/properties";
  const query = "?attractionId=haeundae&type=HOTEL&sort=PRICE_ASC&limit=1&guests=2&checkIn=2027-01-29&checkOut=2027-01-31&maxNightlyPrice=130000&maxDistanceMeters=2000";
  const list = await call<Schemas["LodgingSearch"]>("lodging", path, "get", 200, { url: path + query });
  expect(list.items).toMatchObject([{ id: "coast", totalPrice: 184000 }]);
  expect(list.total).toBeGreaterThan(1);
  const page = await call<Schemas["LodgingSearch"]>("lodging", path, "get", 200, { url: path + query + "&page=2" });
  expect(page.items[0].id).not.toBe("coast");
  const map = await call<Schemas["LodgingSearch"]>("lodging", path, "get", 200, {
    url: path + "?bounds=129.157,35.16,129.16,35.163",
  });
  expect(map.items.map((item) => item.id)).toContain("coast");
  await call("lodging", path, "get", 400, { url: path + "?attractionId=haeundae&checkIn=2027-01-29", code: "INVALID_SEARCH" });

  const detail = await call<Schemas["LodgingDetail"]>("lodging", "/lodging/properties/{lodgingId}", "get", 200, {
    url: "/lodging/properties/coast",
  });
  expect(detail.photos.length).toBeGreaterThan(1);
  expect(detail.name).toMatch(/\(가상\)$/);
  await call("lodging", "/lodging/properties/{lodgingId}", "get", 404, {
    url: "/lodging/properties/unknown", code: "LODGING_NOT_FOUND",
  });
  await call("lodging", "/lodging/properties/{lodgingId}", "get", 400, {
    url: "/lodging/properties/coast?guests=99", code: "INVALID_SEARCH",
  });
});

it("publishes generated reviews without counting them and requires a completed reservation", async () => {
  const original = await call<Schemas["LodgingReviews"]>("lodging", reviewPath, "get", 200, { url: reviewUrl });
  expect(original.items[0].source).toBe("GENERATED");
  expect(original.summary).toEqual({ count: 0, average: null });

  const token = await trial();
  const body = { reservationId: "R-2234", rating: 4, comment: "편리한 위치였어요." };
  const missing = "/lodging/properties/missing/reviews";
  await call("lodging", reviewPath, "get", 404, { url: missing, code: "LODGING_NOT_FOUND" });
  await call("lodging", reviewPath, "post", 404, { url: missing, token, body, code: "LODGING_NOT_FOUND" });
  await call("lodging", reviewPath, "post", 401, { url: reviewUrl, body, code: "INVALID_TOKEN" });
  await call("lodging", reviewPath, "post", 403, {
    url: reviewUrl, token, body: { ...body, reservationId: "R-2285" }, code: "COMPLETED_STAY_REQUIRED",
  });
  await call("lodging", reviewPath, "post", 400, {
    url: reviewUrl, token, body: { ...body, rating: 6 }, code: "INVALID_REVIEW",
  });
  await call("lodging", reviewPath, "post", 201, { url: reviewUrl, token, body });
  await call("lodging", reviewPath, "post", 409, { url: reviewUrl, token, body, code: "REVIEW_EXISTS" });
  const updated = await call<Schemas["LodgingReviews"]>("lodging", reviewPath, "get", 200, { url: reviewUrl });
  expect(updated.summary).toEqual({ count: 1, average: 4 });
  expect(updated.items.map((item) => item.source)).toEqual(["MEMBER", "GENERATED"]);
});

it("returns station matches, grade fares, GeoJSON and the three alternative steps", async () => {
  const stops = await call<Schemas["TransportStops"]>("transport", "/transport/stops", "get", 200, {
    url: "/transport/stops?q=부산",
  });
  expect(stops.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: "busan" })]));
  const trips = await call<Schemas["TransportTrips"]>("transport", "/transport/trips", "get", 200, {
    url: "/transport/trips?from=seoul&to=busan&date=2027-01-29&passengers=2",
  });
  expect(trips.items[0]).toMatchObject({ id: ride.tripId, grades: [{ code: "STANDARD" }, { code: "FIRST" }] });
  await call("transport", "/transport/trips", "get", 400, { code: "INVALID_SEARCH" });
  const route = await call<Schemas["TransportRoute"]>("transport", "/transport/routes/{routeId}", "get", 200, {
    url: "/transport/routes/seoul-busan",
  });
  expect(route.geometry.type).toBe("LineString");
  expect(route.approximate).toBe(true);
  await call("transport", "/transport/routes/{routeId}", "get", 404, {
    url: "/transport/routes/unknown", code: "ROUTE_NOT_FOUND",
  });
  const alternatives = await call<Schemas["TransportAlternatives"]>("transport", "/transport/alternatives", "post", 200, { body: ride });
  expect(alternatives.items.map((item) => item.step)).toEqual(["NEARBY_TIME", "OTHER_ROUTE", "OTHER_DATE"]);
  await call("transport", "/transport/alternatives", "post", 400, { body: {}, code: "INVALID_SELECTION" });

  const rooms = await call<Schemas["LodgingAlternatives"]>("lodging", "/lodging/alternatives", "post", 200, { body: stay });
  expect(rooms.items.map((item) => item.step)).toEqual(["SAME_PROPERTY", "NEARBY_PROPERTY", "OTHER_DATE"]);
  await call("lodging", "/lodging/alternatives", "post", 400, { body: {}, code: "INVALID_SELECTION" });
});

it("isolates carts per account, reports current price, rejects duplicates and starts one item at a time", async () => {
  const token = await trial();
  const other = await trial();
  const items = "/cart/items";
  const item = items + "/{itemId}";
  const start = item + "/start";
  const cart = () => call<Schemas["CartItems"]>("cart", items, "get", 200, { token });
  await call("cart", items, "get", 401, { code: "INVALID_TOKEN" });
  const add = (body: unknown) => call<Schemas["CartItem"]>("cart", items, "post", 201, { token, body });
  const first = await add({ kind: "LODGING", selection: stay });
  const second = await add({ kind: "TRANSPORT", selection: ride });
  expect(first).toMatchObject({ addedPrice: 184000, currentPrice: 184000, point: [129.15865, 35.1614] });
  expect(second).toMatchObject({ routeId: "seoul-busan" });
  expect((await cart())).toMatchObject({ demoCanFailNext: true });
  expect((await cart()).items.find(({ id }) => id === first.id)?.currentPrice).toBe(196000);
  expect((await call<Schemas["CartItems"]>("cart", items, "get", 200, { token: other })).items).toEqual([]);
  await call("cart", items, "post", 409, { token, body: { kind: "LODGING", selection: stay }, code: "DUPLICATE_ITEM" });
  await call("cart", items, "post", 400, { token, body: {}, code: "INVALID_ITEM" });
  for (const [entry, kind] of [[first, "LODGING"], [second, "TRANSPORT"]] as const) {
    const result = await call<Schemas["CartStartResult"]>("cart", start, "post", 200, { token, url: items + "/" + entry.id + "/start" });
    expect(result).toMatchObject({ outcome: "SOLD_OUT", kind, alternatives: { items: expect.any(Array) } });
  }
  await call("cart", item, "put", 404, { token, url: items + "/missing", code: "ITEM_NOT_FOUND" });
  await call("cart", start, "post", 404, { token, url: items + "/missing/start", code: "ITEM_NOT_FOUND" });
  const replacement = { kind: "LODGING", selection: { ...stay, roomId: "view" } };
  await call("cart", item, "put", 200, { token, url: items + "/" + first.id, body: replacement });
  await call("cart", item, "put", 400, { token, url: items + "/" + first.id, body: {}, code: "INVALID_ITEM" });
  await call("cart", item, "put", 409, { token, url: items + "/" + first.id, body: { kind: "TRANSPORT", selection: ride }, code: "DUPLICATE_ITEM" });

  const startUrl = items + "/" + first.id + "/start";
  const demo = await call<Schemas["CartStartResult"]>("cart", start, "post", 200, { token, url: startUrl + "?demo=fail-next" });
  expect(demo.outcome).toBe("SOLD_OUT");
  const retry = await call<Schemas["CartStartResult"]>("cart", start, "post", 200, { token, url: startUrl });
  expect(retry.outcome).toBe("READY");
  expect((await cart()).items).toHaveLength(2);
  const past = await add({ kind: "LODGING", selection: { ...stay, checkIn: "2027-01-19", checkOut: "2027-01-21" } });
  await call("cart", start, "post", 409, { token, url: items + "/" + past.id + "/start", code: "ITEM_IN_PAST" });
  await call("cart", item, "delete", 204, { token, url: items + "/" + first.id });
  await call("cart", item, "delete", 404, { token, url: items + "/" + first.id, code: "ITEM_NOT_FOUND" });
});

it("quotes cancellation, keeps the updated reservation and marks notifications read", async () => {
  const token = await trial();
  const path = "/cart/reservations";
  const detail = path + "/{reservationId}";
  const quote = detail + "/cancellation-quote";
  const cancel = detail + "/cancellation";
  const id = "R-2291";
  const future = await call<Schemas["CartReservations"]>("cart", path, "get", 200, { token, url: path + "?period=UPCOMING" });
  expect(future.items.map((item) => item.id)).toContain(id);
  await call("cart", path, "get", 400, { token, url: path + "?period=anything", code: "INVALID_PERIOD" });
  await call("cart", detail, "get", 200, { token, url: path + "/" + id });
  await call("cart", detail, "get", 404, { token, url: path + "/unknown", code: "RESERVATION_NOT_FOUND" });
  await call("cart", quote, "get", 404, { token, url: path + "/unknown/cancellation-quote", code: "RESERVATION_NOT_FOUND" });
  await call("cart", cancel, "post", 404, { token, url: path + "/unknown/cancellation", code: "RESERVATION_NOT_FOUND" });
  const result = await call<Schemas["CartCancellationQuote"]>("cart", quote, "get", 200, { token, url: path + "/" + id + "/cancellation-quote" });
  expect(result).toMatchObject({ feeRate: 10, refundAmount: 107640 });
  await call("cart", cancel, "post", 200, { token, url: path + "/" + id + "/cancellation" });
  await call("cart", cancel, "post", 409, { token, url: path + "/" + id + "/cancellation", code: "NOT_CANCELLABLE" });
  await call("cart", quote, "get", 409, { token, url: path + "/" + id + "/cancellation-quote", code: "NOT_CANCELLABLE" });
  const past = await call<Schemas["CartReservations"]>("cart", path, "get", 200, { token, url: path + "?period=PAST" });
  expect(past.items).toEqual(expect.arrayContaining([expect.objectContaining({ id, status: "CANCELLED" })]));
  const notices = "/cart/notifications";
  const feed = await call<Schemas["CartNotifications"]>("cart", notices, "get", 200, { token });
  const notification = feed.items.find((item) => item.reservationId === id)!;
  expect(notification).toMatchObject({ kind: "CANCELLED", read: false });
  await call("cart", notices + "/{notificationId}/read", "put", 204, { token, url: notices + "/" + notification.id + "/read" });
  await call("cart", notices + "/{notificationId}/read", "put", 404, {
    token, url: notices + "/unknown/read", code: "NOTIFICATION_NOT_FOUND",
  });
  await call("cart", notices + "/read", "put", 204, { token });
  expect((await call<Schemas["CartNotifications"]>("cart", notices, "get", 200, { token })).unreadCount).toBe(0);
});

it("checks each protected cart operation rejects an unauthenticated request", async () => {
  const cases = [
    ["post", "/items"], ["put", "/items/{itemId}"], ["delete", "/items/{itemId}"],
    ["post", "/items/{itemId}/start"], ["get", "/reservations"],
    ["get", "/reservations/{reservationId}"], ["get", "/reservations/{reservationId}/cancellation-quote"],
    ["post", "/reservations/{reservationId}/cancellation"], ["get", "/notifications"],
    ["put", "/notifications/{notificationId}/read"], ["put", "/notifications/read"],
  ];
  for (const [method, endpoint] of cases) {
    const path = "/cart" + endpoint;
    await call("cart", path, method, 401, { url: path.replace(/\{\w+\}/g, "missing"), code: "INVALID_TOKEN" });
  }
});
