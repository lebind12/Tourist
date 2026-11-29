import { expect, it } from "vitest";
import { returnedPayment } from "../src/service/bookings/toss-payment";

const reservation = { id: "R-123", amount: 10000 };

it("restores the provider return in a browser with no saved order", () => {
  const query = new URLSearchParams("paymentKey=test-callback&orderId=lodging-R-123&amount=10000");
  expect(returnedPayment(query, reservation, "lodging")).toEqual({
    paymentKey: "test-callback", orderId: "lodging-R-123", amount: 10000,
  });
  query.set("orderId", "lodging-another");
  expect(returnedPayment(query, reservation, "lodging")).toBeUndefined();
  query.set("orderId", "lodging-R-123");
  query.set("amount", "1000");
  expect(returnedPayment(query, reservation, "lodging")).toBeUndefined();
});

it("restores a transport callback only for the matching order and amount", () => {
  const transport = { id: "T-123", amount: 10000 };
  const query = new URLSearchParams("paymentKey=test-callback&orderId=transport-T-123&amount=10000");
  expect(returnedPayment(query, transport, "transport")).toEqual({
    paymentKey: "test-callback", orderId: "transport-T-123", amount: 10000,
  });
  query.set("orderId", "lodging-T-123");
  expect(returnedPayment(query, transport, "transport")).toBeUndefined();
  query.set("orderId", "transport-T-123");
  query.set("amount", "1000");
  expect(returnedPayment(query, transport, "transport")).toBeUndefined();
});
