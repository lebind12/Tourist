import { http, HttpResponse } from "msw";

import type { components } from "../../api/schema";

type Schemas = components["schemas"];
type Attraction = Schemas["TourAttraction"];

const attractions = [
  { id: 1, name: "해운대해수욕장", contentType: "12", lat: 35.159084, lng: 129.160279,
    areaCode: "26", sigunguCode: "350", address: "부산광역시 해운대구" },
  { id: 2, name: "부산 감천문화마을", contentType: "12", lat: 35.097461, lng: 129.010597,
    areaCode: "26", sigunguCode: "380", address: "부산광역시 사하구" },
  { id: 3, name: "씨라이프부산아쿠아리움", contentType: "14", lat: 35.159156, lng: 129.161003,
    areaCode: "26", sigunguCode: "350", address: "부산광역시 해운대구" },
  { id: 4, name: "문탠로드", contentType: "28", lat: 35.1573, lng: 129.176,
    areaCode: "26", sigunguCode: "350", address: "부산광역시 해운대구" },
] satisfies Attraction[];

const descriptions: Record<number, string> = {
  1: "부산 해운대의 해수욕장.",
  2: "감천 산비탈에 자리한 문화마을.",
  3: "해운대해수욕장에 있는 수족관.",
  4: "달맞이길을 따라 이어지는 산책로.",
};
const themes: Record<number, string[]> = { 1: ["바다", "자연"], 2: ["도심"] };
const rates: Record<number, number[]> = {
  1: [96.79, 95.6, 69.74, 57.67, 58.53, 66.56, 78.47, 93.23, 89.22, 61.43, 57.33, 56.94, 62.43, 73.56,
    87.59, 89.05, 66.29, 65.1, 60.02, 65.69, 72.62, 96.3, 95.72, 66.76, 62.88, 64.38, 78.57, 95.82, 97.31, 96.81],
  3: [84.61, 81.18, 50.64, 50.66, 49.82, 59.4, 66.07, 98.92, 76.92, 55.53, 51.48, 52.52, 54.71, 62.3,
    86.76, 75.83, 52.75, 47.54, 54.25, 58.29, 64.08, 87.12, 75.02, 56.86, 54.84, 55.73, 57.81, 92.84, 91.27, 91],
};
const stations: Record<number, Schemas["TourNearestStation"][]> = {
  1: [
    { sourceId: "NAT750046", kind: "rail", name: "부전", distanceM: 9120 },
    { sourceId: "NAT014445", kind: "rail", name: "부산", distanceM: 11735 },
    { sourceId: "NAEK700", kind: "bus", name: "부산", distanceM: 15012 },
  ],
  2: [
    { sourceId: "NAT014445", kind: "rail", name: "부산", distanceM: 3541 },
    { sourceId: "NAT750046", kind: "rail", name: "부전", distanceM: 8704 },
    { sourceId: "NAEK700", kind: "bus", name: "부산", distanceM: 22073 },
  ],
};
function distributedPins(pins: Attraction[]) {
  const tiles = new Map<string, { lat: number; lng: number; pins: Attraction[] }>();
  for (const pin of pins) {
    const lat = Math.floor(pin.lat * 8);
    const lng = Math.floor(pin.lng * 8);
    const key = lat + ":" + lng;
    const tile = tiles.get(key);
    if (tile) tile.pins.push(pin);
    else tiles.set(key, { lat, lng, pins: [pin] });
  }
  const cells = new Map<string, { priority: number; lat: number; lng: number; pins: {
    pin: Attraction; occurrence: number; tileRank: number; locations: number; distance: number;
  }[] }>();
  for (const tile of tiles.values()) {
    const lat = Math.floor(tile.lat / 4);
    const lng = Math.floor(tile.lng / 4);
    const key = lat + ":" + lng;
    const cell = cells.get(key) ?? { lat, lng, priority: ((lat + 180) * 257 + (lng + 360) * 499) % 521, pins: [] };
    cells.set(key, cell);

    const centerLat = (tile.lat + 0.5) / 8;
    const centerLng = (tile.lng + 0.5) / 8;
    const occurrences = new Map<string, number>();
    const ranked = tile.pins.sort((a, b) => a.id - b.id).map((pin) => {
      const coordinate = pin.lat + ":" + pin.lng;
      const occurrence = (occurrences.get(coordinate) ?? 0) + 1;
      occurrences.set(coordinate, occurrence);
      const distance = (pin.lat - centerLat) ** 2 + ((pin.lng - centerLng) * Math.cos(centerLat * Math.PI / 180)) ** 2;
      return { pin, occurrence, distance };
    }).sort((a, b) => a.occurrence - b.occurrence || a.distance - b.distance || a.pin.id - b.pin.id);
    ranked.forEach((row, tileRank) => cell.pins.push({ ...row, tileRank, locations: occurrences.size }));
  }
  const ranked = [...cells.values()].flatMap(({ lat, lng, priority, pins }) =>
    pins.sort((a, b) => a.occurrence - b.occurrence || a.tileRank - b.tileRank || b.locations - a.locations
      || a.distance - b.distance || a.pin.id - b.pin.id)
      .map(({ pin }, cellRank) => ({ pin, cellRank, priority, lat, lng })));
  return ranked.sort((a, b) => a.cellRank - b.cellRank || a.priority - b.priority || a.lat - b.lat || a.lng - b.lng)
    .map(({ pin }) => pin);
}

const base = "*/api/tour";
const dayMs = 86_400_000;

type Coordinates = Pick<Attraction, "lat" | "lng">;

function viewportPins(pins: Attraction[], min: Coordinates, max: Coordinates) {
  const cells = new Map<number, { pin: Attraction; distance: number; occurrence: number }[]>();
  const occurrences = new Map<string, number>();
  for (const pin of [...pins].sort((a, b) => a.id - b.id)) {
    const x = (pin.lng - min.lng) / (max.lng - min.lng || 1) * 16;
    const y = (pin.lat - min.lat) / (max.lat - min.lat || 1) * 16;
    const col = Math.min(15, Math.floor(x));
    const row = Math.min(15, Math.floor(y));
    const key = row * 16 + col;
    const coordinate = [pin.lng, pin.lat].join(",");
    const occurrence = occurrences.get(coordinate) ?? 0;
    occurrences.set(coordinate, occurrence + 1);
    const entries = cells.get(key) ?? [];
    entries.push({ pin, occurrence, distance: (x - col - 0.5) ** 2 + (y - row - 0.5) ** 2 });
    cells.set(key, entries);
  }
  return [...cells].flatMap(([cell, entries]) =>
    entries.sort((a, b) => a.occurrence - b.occurrence || a.distance - b.distance || a.pin.id - b.pin.id)
      .map(({ pin }, rank) => ({ pin, cell, rank })))
    .sort((a, b) => a.rank - b.rank || a.cell - b.cell).map(({ pin }) => pin);
}

function distance(a: Coordinates, b: Coordinates): number {
  const radians = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * radians / 2) ** 2
    + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((a.lng - b.lng) * radians / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function validText(value: string | null, maxLength: number): boolean {
  return value === null || (Array.from(value).length <= maxLength && !/\p{Cc}/u.test(value));
}

function parseNumber(value: string | null): number {
  return value?.trim() ? Number(value) : NaN;
}

function integer(value: string | null, fallback: number, min: number, max: number): number | undefined {
  if (!value) return fallback;
  if (!/^[+-]?\d+$/.test(value.trim())) return undefined;
  const parsed = parseNumber(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function problem(status: 400 | 404) {
  const body: Schemas["TourProblem"] = {
    type: "about:blank",
    title: status === 400 ? "Bad Request" : "Not Found",
    status,
    code: status === 400 ? "VALIDATION_FAILED" : "TOUR_ATTRACTION_NOT_FOUND",
  };
  return HttpResponse.json(body, { status, headers: { "Content-Type": "application/problem+json" } });
}

function forecast(id: number): Schemas["TourForecastDay"][] | undefined {
  const todayInSeoul = Date.now() + 9 * 3_600_000;
  return rates[id]?.map((rate, day) => ({
    date: new Date(todayInSeoul + day * dayMs).toISOString().slice(0, 10),
    rate,
    level: rate < 33 ? "낮음" : rate < 67 ? "보통" : "높음",
  }));
}

export const tourHandlers = [
  http.get(`${base}/attractions`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    const q = params.get("q") ?? "";
    const page = integer(params.get("page"), 0, 0, 2_147_483_647);
    const size = integer(params.get("size"), 20, 1, 100);
    const area = params.get("area");
    const sigungu = params.get("sigungu");
    const theme = params.get("theme");
    if (page === undefined || size === undefined || !validText(q, 100) || !validText(area, 20)
      || !validText(sigungu, 20) || !validText(theme, 50)) return problem(400);
    const areaFilter = area?.trim();
    const sigunguFilter = sigungu?.trim();
    const themeFilter = theme?.trim();
    const matches = attractions.filter((item) =>
      item.name.toLowerCase().includes(q.trim().toLowerCase())
      && (!areaFilter || item.areaCode === areaFilter)
      && (!sigunguFilter || item.sigunguCode === sigunguFilter)
      && (!themeFilter || themes[item.id]?.includes(themeFilter)),
    );
    return HttpResponse.json({
      items: matches.slice(page * size, (page + 1) * size), page, size, total: matches.length,
    } satisfies Schemas["TourAttractionPage"]);
  }),

  http.get(`${base}/attractions/in-bounds`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    const minLat = parseNumber(params.get("minLat"));
    const minLng = parseNumber(params.get("minLng"));
    const maxLat = parseNumber(params.get("maxLat"));
    const maxLng = parseNumber(params.get("maxLng"));
    const limit = integer(params.get("limit"), 100, 1, 500);
    const selection = params.get("selection") || "nearest";
    if (limit === undefined || !["nearest", "distributed", "viewport"].includes(selection) || !(-90 <= minLat && minLat <= maxLat && maxLat <= 90
      && -180 <= minLng && minLng <= maxLng && maxLng <= 180)) return problem(400);
    const center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
    const candidates = attractions.filter(({ lat, lng }) => minLat <= lat && lat <= maxLat
      && minLng <= lng && lng <= maxLng);
    const items = selection === "viewport" ? viewportPins(candidates, { lat: minLat, lng: minLng }, { lat: maxLat, lng: maxLng }).slice(0, limit)
      : selection === "distributed" ? distributedPins(candidates).slice(0, limit) : candidates
      .map((item) => ({ item, distanceM: distance(item, center) }))
      .sort((a, b) => a.distanceM - b.distanceM || a.item.id - b.item.id)
      .slice(0, limit).map(({ item }) => item);
    return HttpResponse.json({ items } satisfies Schemas["TourAttractionPins"]);
  }),

  http.get(`${base}/attractions/:id`, ({ params }) => {
    if (typeof params.id !== "string") return problem(400);
    const id = integer(params.id, 0, 1, Number.MAX_SAFE_INTEGER);
    if (!id) return problem(400);
    const item = attractions.find((candidate) => candidate.id === id);
    if (!item) return problem(404);
    const nearbyAttractions = attractions.filter((candidate) => candidate.id !== id)
      .map((candidate) => ({ candidate, distanceM: distance(item, candidate) }))
      .filter(({ distanceM }) => distanceM <= 2000)
      .sort((a, b) => a.distanceM - b.distanceM || a.candidate.id - b.candidate.id)
      .slice(0, 8)
      .map(({ candidate: { id: nearbyId, name, contentType, lat, lng } }) =>
        ({ id: nearbyId, name, contentType, lat, lng, description: descriptions[nearbyId] }));
    const crowdForecast = forecast(id);
    return HttpResponse.json({
      ...item, overview: descriptions[id], themes: themes[id] ?? [],
      nearbyAttractions, nearestStations: stations[id] ?? [],
      ...(crowdForecast ? { crowdForecast } : {}),
    } satisfies Schemas["TourAttractionDetail"]);
  }),

  http.get(`${base}/recommendations`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    const limit = integer(params.get("limit"), 10, 1, 100);
    if (limit === undefined || (kind !== "rising" && kind !== "quiet")) return problem(400);
    const items = attractions.flatMap((item) => {
      const window = rates[item.id]?.slice(0, kind === "rising" ? 7 : 30);
      if (!window?.length) return [];
      return [{ ...item, averageRate: window.reduce((sum, rate) => sum + rate, 0) / window.length }];
    }).sort((a, b) => (kind === "rising" ? b.averageRate - a.averageRate : a.averageRate - b.averageRate)
      || a.id - b.id).slice(0, limit);
    return HttpResponse.json({ kind, items } satisfies Schemas["TourRecommendations"]);
  }),
];
