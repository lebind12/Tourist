// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TransportPanel } from "../src/service/map/TransportPanel";
import type { MapCart } from "../src/service/map/CartDock";
import type { Trip } from "../src/service/map/model";

const locations = vi.hoisted(() => [
  { id: "seoul", name: "서울역", mode: "RAIL", point: [127, 37] },
  { id: "busan", name: "부산역", mode: "RAIL", point: [129, 35] },
]);
const trip = {
  id: "next-day", routeId: "seoul-busan", vehicle: "KTX", mode: "RAIL", from: "seoul", to: "busan",
  departureAt: "2027-01-04T00:00:00Z", arrivalAt: "2027-01-05T00:00:00Z", minutes: 1440,
  grades: [{ code: "STANDARD", name: "일반실", remaining: 8, fare: 59800 }],
} satisfies Trip;

vi.mock("../src/service/map/api", () => ({
  stopMatches: async (name: string) => locations.filter((stop) => stop.name === name),
  tripResults: async () => [trip, { ...trip, id: "same-day", arrivalAt: "2027-01-04T03:00:00Z", minutes: 180 }],
  routeDetail: async () => undefined,
}));

afterEach(cleanup);

it("labels the arrival as next day only when the Seoul calendar date changes", async () => {
  const cart: MapCart = {
    count: 0, busy: false, status: "", retryAt: undefined, flight: undefined,
    contains: () => false, toggle: async () => {}, finishFlight: () => {},
  };
  render(<TransportPanel close={() => {}} onRoute={() => {}} onHighlight={() => {}} cart={cart} />);
  fireEvent.change(screen.getByLabelText("출발지"), { target: { value: "서울역" } });
  fireEvent.click(await screen.findByRole("button", { name: "서울역" }));
  fireEvent.change(screen.getByLabelText("도착지"), { target: { value: "부산역" } });
  fireEvent.click(await screen.findByRole("button", { name: "부산역" }));
  fireEvent.click(screen.getByRole("button", { name: /^검색$/ }));

  expect(await screen.findByText("09:00 → 익일 09:00")).toBeTruthy();
  expect(screen.getByText("24시간 0분")).toBeTruthy();
  expect(screen.getByText("09:00 → 12:00")).toBeTruthy();
});
