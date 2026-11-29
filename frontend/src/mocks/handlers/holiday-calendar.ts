import { atSeoul, shiftDate, today } from "./mock-http";

const eventOffsets = new Map([
  ["ktx-101", 1],
  ["ktx-107", 1],
  ["ktx-421", 2],
  ["ktx-509", 4],
  ["bus-301", 5],
]);

export function holidayTripDate(tripId: string, date = today()) {
  const offset = eventOffsets.get(tripId);
  return offset === undefined ? undefined : shiftDate(date, offset);
}

export const previewOpensAt = atSeoul("2027-02-01", "10:00");
export const previewServiceDate = "2027-02-10";

export function previewStatus(now = Date.now()) {
  if (now < Date.parse(previewOpensAt)) return "UPCOMING";
  return now < Date.parse(atSeoul(shiftDate(previewServiceDate, 6), "00:00")) ? "OPEN" : "CLOSED";
}

export function holidayEventForTrip(tripId: string, date: string) {
  if (holidayTripDate(tripId) === date) return "seollal";
  if (previewStatus() === "OPEN" && holidayTripDate(tripId, previewServiceDate) === date) return "seollal-preview";
}
