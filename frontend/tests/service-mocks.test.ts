import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { components } from "../src/api/schema";
import { cartHandlers, notificationHandlers, resetCartMock } from "../src/mocks/handlers/cart";
import { lodgingHandlers, resetLodgingMock } from "../src/mocks/handlers/lodging";
import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";
import { transportHandlers } from "../src/mocks/handlers/transport";
import { call, expectContractCoverage, origin, trial } from "./t02-contract";

type Schemas = components["schemas"];
const server = setupServer(...memberAuthHandlers, ...lodgingHandlers, ...transportHandlers, ...cartHandlers, ...notificationHandlers);
const stay = { lodgingId: "coast", roomId: "basic", checkIn: "2027-01-29", checkOut: "2027-01-31", guests: 2 };
const ride = { tripId: "ktx-101", date: "2027-01-29", grade: "STANDARD", passengers: 2 };
const reviewPath = "/lodging/properties/{lodgingId}/reviews";
const reviewUrl = "/lodging/properties/coast/reviews";
const date = Date.parse("2027-01-26T12:00:00+09:00");
const checkoutSelection = { ...stay, roomId: "view" };
const reservations = "/lodging/reservations";
const reservation = reservations + "/{id}";
const prepare = reservation + "/payment";
const confirm = "/lodging/payments/confirm";
const quote = reservation + "/cancellation-quote";
const cancel = reservation + "/cancellation";
const webhook = "/lodging/payments/webhook";
const cart = "/cart/items";
const start = cart + "/{itemId}/start";
const guest = { guestName: "홍길동" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(async () => {
  vi.setSystemTime(date);
  await resetMemberAuthMock();
  resetCartMock();
  resetLodgingMock();
});
afterAll(async () => {
  vi.useRealTimers();
  server.close();
  await expectContractCoverage(["cart", "lodging", "transport"], [
    "cart /cart/items get 429",
    "cart /cart/reservations get 429",
    "cart /cart/reservations/{reservationId} get 409", // Requires a delayed Kafka projection, covered in connected tests.
    "cart /cart/reservations/{reservationId} get 429",
    "cart /cart/reservations/{reservationId}/cancellation-quote get 429",
    "cart /cart/reservations/{reservationId}/cancellation post 429",
    "cart /cart/reservations/{reservationId}/cancellation post 502",
    "lodging /lodging/properties get 429",
    "lodging /lodging/properties/{lodgingId} get 429",
    "lodging /lodging/properties/{lodgingId}/reviews get 429",
    "lodging /lodging/properties/{lodgingId}/reviews post 429",
    "lodging /lodging/alternatives post 429",
    "lodging /lodging/payments/webhook post 429",
    "lodging /lodging/reservations post 429",
    "lodging /lodging/reservations/{id} get 429",
    "lodging /lodging/reservations/{id}/payment post 429",
    "lodging /lodging/payments/confirm post 429",
    "lodging /lodging/reservations/{id}/cancellation-quote get 429",
    "lodging /lodging/reservations/{id}/cancellation post 429",
    "lodging /lodging/reservations/{id}/cancellation post 502",
  ]);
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
  expect(detail).not.toHaveProperty("distanceMeters");
  const nearby = await call<Schemas["LodgingDetail"]>("lodging", "/lodging/properties/{lodgingId}", "get", 200, {
    url: "/lodging/properties/coast?attractionId=1",
  });
  expect(nearby.distanceMeters).toBeGreaterThan(0);
  await call("lodging", path, "get", 400, { url: path + "?bounds=127,35,130,36", code: "INVALID_SEARCH" });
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
  await call("transport", "/transport/stops", "get", 400, { url: "/transport/stops?mode=bad", code: "INVALID_SEARCH" });
  const trips = await call<Schemas["TransportTrips"]>("transport", "/transport/trips", "get", 200, {
    url: "/transport/trips?from=seoul&to=busan&date=2027-01-29&passengers=2",
  });
  expect(trips.items[0]).toMatchObject({ id: ride.tripId, grades: [{ code: "STANDARD" }, { code: "FIRST" }] });
  await call("transport", "/transport/trips", "get", 400, { code: "INVALID_SEARCH" });
  const layout = await call<Schemas["TransportSeatMap"]>("transport", "/transport/trips/{tripId}/seats", "get", 200, {
    url: "/transport/trips/ktx-107/seats",
  });
  expect(layout.layout.cars.map((car) => car.class)).toEqual(["standard", "first", "standard"]);
  await call("transport", "/transport/trips/{tripId}/seats", "get", 404, {
    url: "/transport/trips/unknown/seats", code: "TRIP_NOT_FOUND",
  });
  const route = await call<Schemas["TransportRoute"]>("transport", "/transport/routes/{routeId}", "get", 200, {
    url: "/transport/routes/seoul-busan",
  });
  expect(route.geometry.type).toBe("LineString");
  expect(route.approximate).toBe(false);
  expect(route.geometry.coordinates.length).toBeGreaterThan(2);
  await call("transport", "/transport/routes/{routeId}", "get", 404, {
    url: "/transport/routes/yongsan-gwangju", code: "ROUTE_NOT_FOUND",
  });
  await call("transport", "/transport/routes/{routeId}", "get", 404, {
    url: "/transport/routes/unknown", code: "ROUTE_NOT_FOUND",
  });
  const alternatives = await call<Schemas["TransportAlternatives"]>("transport", "/transport/alternatives", "post", 200, { body: ride });
  expect(alternatives.items.map((item) => item.step)).toEqual(["NEARBY_TIME", "OTHER_ROUTE", "OTHER_DATE"]);
  await call("transport", "/transport/alternatives", "post", 400, { body: {}, code: "INVALID_SELECTION" });

  const rooms = await call<Schemas["LodgingAlternatives"]>("lodging", "/lodging/alternatives", "post", 200, { body: stay });
  expect(rooms.items.map((item) => item.step)).toEqual(["SAME_PROPERTY", "NEARBY_PROPERTY", "OTHER_DATE"]);
  expect(rooms.items.find(({ step }) => step === "NEARBY_PROPERTY")?.totalPrice).toBeGreaterThanOrEqual(184000 * 0.7);
  const luxury = await call<Schemas["LodgingAlternatives"]>("lodging", "/lodging/alternatives", "post", 200, {
    body: { ...stay, roomId: "view" },
  });
  expect(luxury.items.every(({ step, totalPrice }) => step !== "NEARBY_PROPERTY" || Math.abs(totalPrice - 256000) <= 76800)).toBe(true);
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
  for (const entry of [first, second]) {
    const result = await call<Schemas["CartProblem"]>("cart", start, "post", 409, {
      token, url: items + "/" + entry.id + "/start", code: "SOLD_OUT",
    });
    expect(result.alternatives?.items).not.toHaveLength(0);
  }
  await call("cart", item, "put", 404, { token, url: items + "/missing", code: "ITEM_NOT_FOUND" });
  await call("cart", start, "post", 404, { token, url: items + "/missing/start", code: "ITEM_NOT_FOUND" });
  const replacement = { kind: "LODGING", selection: { ...stay, roomId: "view" } };
  await call("cart", item, "put", 200, { token, url: items + "/" + first.id, body: replacement });
  await call("cart", item, "put", 400, { token, url: items + "/" + first.id, body: {}, code: "INVALID_ITEM" });
  await call("cart", item, "put", 409, { token, url: items + "/" + first.id, body: { kind: "TRANSPORT", selection: ride }, code: "DUPLICATE_ITEM" });

  const startUrl = items + "/" + first.id + "/start";
  await call("cart", start, "post", 409, { token, url: startUrl + "?demo=fail-next", code: "SOLD_OUT" });
  const retry = await call<Schemas["CartStartReady"]>("cart", start, "post", 200, { token, url: startUrl });
  expect(Object.keys(retry).sort()).toEqual(["holdExpiresAt", "reservationId"]);
  expect((await cart()).items).toHaveLength(2);
  const readyRide = await add({ kind: "TRANSPORT", selection: { ...ride, tripId: "ktx-107" } });
  await call("cart", start, "post", 200, { token, url: items + "/" + readyRide.id + "/start" });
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

it("starts one hold per cart entry, validates the server price, and settles an uncertain approval", async () => {
  const token = await trial();
  const other = await trial();
  const item = await call<Schemas["CartLodgingItem"]>("cart", cart, "post", 201, { token, body: { kind: "LODGING", selection: checkoutSelection } });
  const url = cart + "/" + item.id + "/start";
  await call("cart", start, "post", 429, { token, url: url + "?demo=busy-once", code: "TOO_MANY_REQUESTS" });
  const first = await call<Schemas["CartStartReady"]>("cart", start, "post", 200, { token, url: url + "?demo=busy-once" });
  expect(first.holdExpiresAt).toBe(new Date(date + 600_000).toISOString());
  expect((await call<Schemas["CartStartReady"]>("cart", start, "post", 200, { token, url })).reservationId).toBe(first.reservationId);
  const detail = reservations + "/" + first.reservationId;
  await call("lodging", reservation, "get", 401, { url: detail, code: "INVALID_TOKEN" });
  await call("lodging", reservation, "get", 404, { token: other, url: detail, code: "RESERVATION_NOT_FOUND" });
  const pending = await call<Schemas["LodgingReservation"]>("lodging", reservation, "get", 200, { token, url: detail });
  expect(pending).toMatchObject({ status: "PAYMENT_PENDING", guestName: null, amount: item.currentPrice });
  await call("lodging", prepare, "post", 400, { token, url: detail + "/payment", body: {}, code: "INVALID_GUEST_NAME" });
  const payment = await call<Schemas["LodgingPayment"]>("lodging", prepare, "post", 200, { token, url: detail + "/payment", body: guest });
  expect(payment.amount).toBe(item.currentPrice);
  const { orderId, amount } = payment;
  await call("lodging", confirm, "post", 400, { token, body: { orderId, amount: amount - 1, paymentKey: "demo-success" }, code: "AMOUNT_MISMATCH" });
  await call("lodging", confirm, "post", 409, { token, body: { orderId, amount, paymentKey: "demo-declined" }, code: "PAYMENT_DECLINED" });
  vi.setSystemTime(date + 599_000);
  const body = { orderId, amount, paymentKey: "demo-unknown" };
  await call("lodging", confirm, "post", 503, { token, body, code: "PAYMENT_UNKNOWN" });
  vi.setSystemTime(date + 601_000);
  expect((await call<Schemas["LodgingReservation"]>("lodging", reservation, "get", 200, { token, url: detail })).status).toBe("CONFIRMING");
  await call("lodging", quote, "get", 409, { token, url: detail + "/cancellation-quote", code: "NOT_CANCELLABLE" });
  await call("lodging", prepare, "post", 409, { token, url: detail + "/payment", body: guest, code: "PAYMENT_NOT_AVAILABLE" });
  vi.setSystemTime(date + 610_000);
  const settled = await call<Schemas["LodgingReservation"]>("lodging", reservation, "get", 200, { token, url: detail });
  expect(settled).toMatchObject({ status: "CONFIRMED", guestName: guest.guestName });
  expect(await call("lodging", confirm, "post", 200, { token, body })).toEqual(settled);
  expect((await call<Schemas["CartItems"]>("cart", cart, "get", 200, { token })).items).toEqual([]);
  const refund = await call<Schemas["LodgingCancellationQuote"]>("lodging", quote, "get", 200, { token, url: detail + "/cancellation-quote" });
  expect(refund.refundAmount % 1000).toBe(0);
  expect(await call("lodging", cancel, "post", 200, { token, url: detail + "/cancellation" }))
    .toMatchObject({ reservation: { status: "CANCELLED" }, quote: refund });
  await call("lodging", cancel, "post", 409, { token, url: detail + "/cancellation", code: "NOT_CANCELLABLE" });
});

it("returns alternatives for a sold-out room and releases an expired hold", async () => {
  const token = await trial();
  await call("lodging", reservations, "post", 401, { body: checkoutSelection, code: "INVALID_TOKEN" });
  await call("lodging", reservations, "post", 400, { token, body: {}, code: "INVALID_SELECTION" });
  const soldOut = await call<Schemas["LodgingBookingProblem"]>("lodging", reservations, "post", 409, {
    token, body: { ...checkoutSelection, roomId: "basic" }, code: "SOLD_OUT",
  });
  expect(soldOut.alternatives?.items).toHaveLength(3);
  const pending = await call<Schemas["LodgingReservation"]>("lodging", reservations, "post", 201, { token, body: checkoutSelection });
  vi.setSystemTime(date + 601_000);
  const detail = reservations + "/" + pending.id;
  const missing = reservations + "/missing";
  for (const [path, method, url, body] of [
    [prepare, "post", "/payment", guest],
    [quote, "get", "/cancellation-quote", undefined],
    [cancel, "post", "/cancellation", undefined],
  ] as const) {
    await call("lodging", path, method, 401, { url: detail + url, body, code: "INVALID_TOKEN" });
    await call("lodging", path, method, 404, { url: missing + url, token, body, code: "RESERVATION_NOT_FOUND" });
  }
  const paymentBody = { orderId: "lodging-" + pending.id, amount: pending.amount, paymentKey: "demo-success" };
  await call("lodging", confirm, "post", 401, { body: paymentBody, code: "INVALID_TOKEN" });
  await call("lodging", confirm, "post", 404, {
    token, body: { ...paymentBody, orderId: "lodging-missing" }, code: "RESERVATION_NOT_FOUND",
  });
  await call("lodging", prepare, "post", 410, { token, url: detail + "/payment", body: guest, code: "HOLD_EXPIRED" });
  await call("lodging", confirm, "post", 410, { token, body: paymentBody, code: "HOLD_EXPIRED" });
  expect((await call<Schemas["LodgingReservation"]>("lodging", reservation, "get", 200, { token, url: detail })).status).toBe("EXPIRED");
  const next = await call<Schemas["LodgingReservation"]>("lodging", reservations, "post", 201, { token, body: checkoutSelection });
  expect(next.id).not.toBe(pending.id);
  await call("lodging", webhook, "post", 400, { body: {}, code: "INVALID_WEBHOOK" });
  await call("lodging", webhook, "post", 200, {
    body: {
      eventType: "PAYMENT_STATUS_CHANGED", createdAt: "2027-01-26T12:00:00.000000",
      data: { orderId: "lodging-R-20551", paymentKey: "demo-success", status: "DONE" },
    },
  });
});

it("holds a pair atomically across members and releases it on expiry", async () => {
  const selection = { ...ride, tripId: "ktx-107" };
  const members = await Promise.all([trial(), trial()]);
  const ids = await Promise.all(members.map(async (token) => {
    const item = await call<Schemas["CartItem"]>("cart", cart, "post", 201, {
      token, body: { kind: "TRANSPORT", selection },
    });
    return (await call<Schemas["CartStartReady"]>("cart", start, "post", 200, {
      token, url: `${cart}/${item.id}/start`,
    })).reservationId;
  }));
  const first = { carNumber: 1, seatNumber: "1A" };
  const others = [{ carNumber: 1, seatNumber: "1B" }, { carNumber: 1, seatNumber: "1C" }];
  const hold = (index: number) => fetch(origin + "/api/transport/reservations/" + ids[index] + "/seats", {
    method: "PUT", headers: { Authorization: "Bearer " + members[index], "Content-Type": "application/json" },
    body: JSON.stringify({ seats: [first, others[index]] }),
  });
  const results = await Promise.all([hold(0), hold(1)]);
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winner = results.findIndex(({ status }) => status === 200);
  const loser = 1 - winner;
  expect(await results[loser].json()).toMatchObject({ code: "SOLD_OUT" });

  const states = async (travelDate: string) => (await call<Schemas["TransportSeatMap"]>(
    "transport", "/transport/trips/{tripId}/seats", "get", 200,
    { url: `/transport/trips/${selection.tripId}/seats?date=${travelDate}` },
  )).states;
  expect(await states(selection.date)).toEqual(expect.arrayContaining([
    { ...first, status: "held" }, { ...others[winner], status: "held" }, { ...others[loser], status: "available" },
  ]));
  expect(await states("2027-01-30")).toContainEqual({ ...first, status: "available" });

  vi.setSystemTime(date + 301_000);
  expect((await hold(winner)).status).toBe(410);
  expect(await states(selection.date)).toContainEqual({ ...first, status: "available" });
  const retry = await hold(loser);
  expect(retry.status).toBe(200);
  const { amount } = await retry.json();
  const payment = await fetch(origin + "/api/transport/payments/confirm", {
    method: "POST", headers: { Authorization: "Bearer " + members[loser], "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: "transport-" + ids[loser], amount,
      paymentKey: "demo-success" }),
  });
  expect(payment.status).toBe(200);
  expect(await states(selection.date)).toContainEqual({ ...first, status: "sold" });
});
