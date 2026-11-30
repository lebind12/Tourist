import { seoulCalendarDay } from "../../common/seoul-date";
import type { components } from "../../api/schema";
import type { CartDraft } from "../bookings/data";

type Schemas = components["schemas"];
export type Point = [number, number];
export type Viewport = [west: number, south: number, east: number, north: number];
export const peninsulaBounds: Viewport = [124, 33, 132, 43.1];
export type BrowseCamera = { center: Point; zoom: number };

export function opensMap(params: URLSearchParams) {
  return params.get("view") === "nationwide"
    || ["q", "attractionId", "lodgingId", "routeId"].some((key) => Boolean(params.get(key)));
}

export function browseCamera(value: string | null): BrowseCamera | undefined {
  const fields = value?.split(",");
  if (fields?.length !== 3 || fields.some((field) => !field.trim())) return;
  const [lng, lat, zoom] = fields.map(Number);
  if (Math.abs(lng) <= 180 && Math.abs(lat) <= 85 && zoom >= 2 && zoom <= 19) {
    return { center: [lng, lat], zoom };
  }
}

export type Attraction = Schemas["TourAttraction"];
export type AttractionDetail = Schemas["TourAttractionDetail"];
export type Stay = Schemas["LodgingCard"];
export type StayDetail = Schemas["LodgingDetail"];
export type Stop = Schemas["TransportStop"];
export type Trip = Schemas["TransportTrip"];
export type Route = Schemas["TransportRoute"];
export type RouteSelection = { from: Stop; to: Stop; route?: Route };
export type StayDates = { checkIn: string; checkOut: string; guests: number };
export type StayFilters = StayDates & {
  minNightlyPrice?: number;
  maxNightlyPrice?: number;
  type?: Stay["type"];
  maxDistanceMeters?: number;
  sort: "DISTANCE" | "PRICE_ASC" | "PRICE_DESC";
  page: number;
};

export type MapPin = { id: string; point: Point; label: string } & (
  | { kind: "tour"; attractionId: number; detail?: string; routeTarget?: boolean; selected?: boolean }
  | { kind: "stay"; propertyId: string; price?: string }
  | { kind: "stop" }
);

export function pinMode(zoom: number) { return zoom < 11 ? "tour" : zoom < 13.5 ? "cluster" : "detail"; }

export function viewportQuery([west, south, east, north]: Viewport) {
  const minLng = Math.max(-180, west);
  const maxLng = Math.min(180, east);
  const minLat = Math.max(-90, south);
  const maxLat = Math.min(90, north);
  if (minLng >= maxLng || minLat >= maxLat) return undefined;
  return { minLng, minLat, maxLng, maxLat, limit: 100 };
}

export function lodgingBounds(bounds: Viewport) {
  const query = viewportQuery(bounds);
  if (!query || !bounds.every(Number.isFinite)) return;
  const { minLng, minLat, maxLng, maxLat } = query;
  const lng = (minLng + maxLng) / 2;
  const lat = (minLat + maxLat) / 2;
  const rounded = [Math.max(minLng, lng - 1), Math.max(minLat, lat - 1),
    Math.min(maxLng, lng + 1), Math.min(maxLat, lat + 1)].map((value) => value.toFixed(6));
  if (rounded[0] === rounded[2] || rounded[1] === rounded[3]) return;
  return rounded.join(",");
}

export const point = ([lng, lat]: number[]): Point => [lng, lat];
export const tourPoint = ({ lng, lat }: Pick<Attraction, "lng" | "lat">): Point => [lng, lat];

export function coincidentPoints(pins: MapPin[]) {
  const groups = new Map<string, { point: Point; pins: MapPin[] }>();
  for (const pin of pins) {
    const key = pin.point.join(",");
    const group = groups.get(key);
    if (group) group.pins.push(pin);
    else groups.set(key, { point: pin.point, pins: [pin] });
  }
  return [...groups.values()];
}

export function cartKey(draft: CartDraft) {
  if (draft.kind === "LODGING") {
    const { lodgingId, roomId, checkIn, checkOut } = draft.selection;
    return JSON.stringify([draft.kind, lodgingId, roomId, checkIn, checkOut]);
  }
  const { tripId, date, grade } = draft.selection;
  return JSON.stringify([draft.kind, tripId, date, grade]);
}

export function dateOffset(date: string, days: number) {
  const time = new Date(date + "T00:00:00Z");
  time.setUTCDate(time.getUTCDate() + days);
  return time.toISOString().slice(0, 10);
}
export function initialFilters(): StayFilters {
  return { checkIn: "", checkOut: "", guests: 1, sort: "DISTANCE", page: 1 };
}
export function searchDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined;
}

export function searchCount(value: string | null) {
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 1 && count <= 8 ? count : 1;
}
export function defaultVisit() { return dateOffset(seoulCalendarDay(), 1); }

export function demoStayDates(params: URLSearchParams): StayDates {
  const today = seoulCalendarDay();
  const checkIn = searchDate(params.get("checkIn"));
  const checkOut = searchDate(params.get("checkOut"));
  const count = params.get("guests");
  const guests = count && /^[1-8]$/.test(count) ? Number(count) : 1;
  if (checkIn && checkOut && today <= checkIn && checkIn < checkOut
    && Date.parse(checkOut) - Date.parse(checkIn) <= 30 * 86_400_000) {
    return { checkIn, checkOut, guests };
  }
  return { checkIn: dateOffset(today, 1), checkOut: dateOffset(today, 3), guests };
}

export function stayDates({ checkIn, checkOut, guests }: StayDates) {
  return { checkIn: checkIn || undefined, checkOut: checkOut || undefined, guests };
}
