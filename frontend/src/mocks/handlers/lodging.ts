import { http, HttpResponse } from "msw";
import { canReview } from "./cart-state";
import { lodgingCheckoutHandlers } from "./lodging-checkout";
import { attractions, lodgingAlternatives, lodgingSelection, properties, propertiesById, propertyCard, propertyDetail, stayDates } from "./lodging-state";
import { isInteger, mockMember, problem, requestObject, type Schemas } from "./mock-http";

import { sharedMockState } from "./shared-mock-state";

type Review = Schemas["LodgingReview"];
type Card = Schemas["LodgingCard"];
const path = "*/api/lodging";
const submitted = sharedMockState("lodging-reviews", 1, () => ({ reviews: [] as { key: string; lodgingId: string; review: Review }[] }));

export const resetLodgingMock = submitted.reset;

function generated(lodgingId: string): Review {
  const property = propertiesById.get(lodgingId)!;
  const landmark = property.attractionId === "haeundae" ? "해운대 해수욕장" : "감천문화마을";
  return {
    id: "demo-" + lodgingId, source: "GENERATED", author: "Tourist 데모", rating: 4,
    comment: landmark + " 가까이에 있고, 체크인은 오후 3시부터예요.",
    createdAt: "2026-11-20T12:00:00+09:00",
  };
}

function attractionCenter(id: string | null) {
  return attractions.get(id === "1" ? "haeundae" : id === "2" ? "gamcheon" : id ?? "");
}

function viewport(value: string | null) {
  if (!value) return null;
  const values = value.split(",");
  if (values.length !== 4 || values.some((field) => !/^-?\d+(?:\.\d+)?$/.test(field))) return null;
  const [west, south, east, north] = values.map(Number);
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north || Math.round((east - west) * 1e9) > 2e9 || Math.round((north - south) * 1e9) > 2e9) return null;
  return { center: [(west + east) / 2, (south + north) / 2],
    contains: ([x, y]: number[]) => west <= x && x <= east && south <= y && y <= north };
}

const sorting = {
  DISTANCE: (a: Card, b: Card) => a.distanceMeters - b.distanceMeters,
  PRICE_ASC: (a: Card, b: Card) => a.nightlyPrice - b.nightlyPrice,
  PRICE_DESC: (a: Card, b: Card) => b.nightlyPrice - a.nightlyPrice,
};

export const lodgingHandlers = [
  ...lodgingCheckoutHandlers,
  http.get(path + "/properties", ({ request }) => {
    const query = new URL(request.url).searchParams;
    const attractionId = query.get("attractionId");
    const attraction = attractionId === "1" ? "haeundae" : attractionId === "2" ? "gamcheon" : attractionId;
    const bounds = viewport(query.get("bounds"));
    const dates = stayDates(query);
    const page = Number(query.get("page") ?? 1);
    const limit = Number(query.get("limit") ?? 20);
    const min = Number(query.get("minNightlyPrice") ?? 0);
    const max = Number(query.get("maxNightlyPrice") ?? Number.MAX_SAFE_INTEGER);
    const maxDistance = Number(query.get("maxDistanceMeters") ?? Number.MAX_SAFE_INTEGER);
    const type = query.get("type");
    const sort = query.get("sort") ?? "DISTANCE";
    if (Boolean(attraction) === Boolean(bounds) || (query.has("bounds") && !bounds)
      || !dates || !isInteger(page, 1) || !isInteger(limit, 1, 100) || !isInteger(min, 0, max)
      || !isInteger(max, 0) || !isInteger(maxDistance, 1) || !Object.hasOwn(sorting, sort)
      || (type && !["HOTEL", "MOTEL", "PENSION", "GUESTHOUSE"].includes(type))) return problem(400, "INVALID_SEARCH");

    const center = bounds?.center ?? attractions.get(attraction ?? "");
    const matches = center ? properties
      .filter((property) => bounds ? bounds.contains(property.point) : property.attractionId === attraction)
      .filter(({ rooms }) => rooms.some(({ capacity }) => capacity >= dates.guests))
      .map((property) => propertyCard(property, center, dates))
      .filter((item) => (!type || item.type === type) && item.nightlyPrice >= min
        && item.nightlyPrice <= max && item.distanceMeters <= maxDistance)
      .sort(sorting[sort as keyof typeof sorting]) : [];
    const items = matches.slice((page - 1) * limit, page * limit);
    return HttpResponse.json({ items, total: matches.length, page, limit } satisfies Schemas["LodgingSearch"]);
  }),
  http.get(path + "/properties/:lodgingId", ({ params, request }) => {
    const property = propertiesById.get(String(params.lodgingId));
    if (!property) return problem(404, "LODGING_NOT_FOUND");
    const query = new URL(request.url).searchParams;
    const dates = stayDates(query);
    const center = attractionCenter(query.get("attractionId"));
    if (!dates || (query.has("attractionId") && !center)) return problem(400, "INVALID_SEARCH");
    return HttpResponse.json(propertyDetail(property, dates, center));
  }),
  http.get(path + "/properties/:lodgingId/reviews", ({ params }) => {
    const id = String(params.lodgingId);
    if (!propertiesById.has(id)) return problem(404, "LODGING_NOT_FOUND");
    const reviews = submitted.read((state) => state.reviews.filter((record) => record.lodgingId === id)
      .map(({ review }) => review).reverse());
    const count = reviews.length;
    const average = count ? reviews.reduce((sum, review) => sum + review.rating, 0) / count : null;
    return HttpResponse.json({ items: [...reviews, generated(id)].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 100), summary: { count, average } } satisfies Schemas["LodgingReviews"]);
  }),
  http.post(path + "/properties/:lodgingId/reviews", async ({ params, request }) => {
    const member = await mockMember(request);
    if (!member) return problem(401, "INVALID_TOKEN");
    const lodgingId = String(params.lodgingId);
    if (!propertiesById.has(lodgingId)) return problem(404, "LODGING_NOT_FOUND");

    const body = await requestObject(request);
    const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
    if (!body || Object.keys(body).length !== 3 || !isInteger(body.rating, 1, 5)
      || typeof body.reservationId !== "string" || !body.reservationId
      || !comment || [...comment].length > 1000) return problem(400, "INVALID_REVIEW");
    if (!canReview(member.id, lodgingId, body.reservationId)) return problem(403, "COMPLETED_STAY_REQUIRED");
    const key = member.id + ":" + body.reservationId;
    const review: Review = { id: crypto.randomUUID(), source: "MEMBER", author: member.displayName,
      rating: body.rating, comment, createdAt: new Date().toISOString() };
    return submitted.update((state) => {
      if (state.reviews.some((entry) => entry.key === key)) return problem(409, "REVIEW_EXISTS");
      state.reviews.push({ key, lodgingId, review });
      return HttpResponse.json(review, { status: 201 });
    });
  }),
  http.post(path + "/alternatives", async ({ request }) => {
    const selection = lodgingSelection(await requestObject(request));
    return selection ? HttpResponse.json(lodgingAlternatives(selection)) : problem(400, "INVALID_SELECTION");
  }),
];
