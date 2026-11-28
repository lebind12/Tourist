import { createApiClient } from "../../api/client";
import { RequestFailure, requestData } from "../bookings/data";
import { stayDates, viewportQuery, type StayDates, type StayFilters, type Viewport } from "./model";

const api = createApiClient();

export async function searchAttractions(q: string, signal: AbortSignal) {
  const search = async (query: string) => requestData(await api.GET("/tour/attractions", {
    params: { query: { q: query, size: 8 } }, signal,
  }), "관광지를 불러오지 못했어요.").items;
  const matches = await search(q);
  const compact = q.replace(/\s/g, "");
  return matches.length || compact === q ? matches : search(compact);
}

export async function attractionRecommendations(signal: AbortSignal) {
  const groups = await Promise.all((["rising", "quiet"] as const).map(async (kind) =>
    requestData(await api.GET("/tour/recommendations", { params: { query: { kind, limit: 4 } }, signal }),
      "추천 관광지를 불러오지 못했어요.").items));
  return [...new Map(groups.flat().map((item) => [item.id, item])).values()];
}

export async function attractionDetail(id: number, signal: AbortSignal) {
  return requestData(await api.GET("/tour/attractions/{id}", { params: { path: { id } }, signal }), "관광지 정보를 불러오지 못했어요.");
}

export async function tourPins(bounds: Viewport, signal: AbortSignal) {
  const query = viewportQuery(bounds);
  if (!query) return [];
  return requestData(await api.GET("/tour/attractions/in-bounds", { params: { query }, signal }),
    "지도에서 관광지를 불러오지 못했어요.").items;
}

export async function stayResults(location: { attractionId: string } | { bounds: string }, filters: StayFilters, signal: AbortSignal) {
  const query = { ...filters, ...stayDates(filters), ...location, limit: 20 };
  return requestData(await api.GET("/lodging/properties", { params: { query }, signal }), "숙소 목록을 불러오지 못했어요.");
}

export async function stayDetail(lodgingId: string, dates: StayDates, signal: AbortSignal) {
  return requestData(await api.GET("/lodging/properties/{lodgingId}", {
    params: { path: { lodgingId }, query: stayDates(dates) }, signal,
  }), "숙소 정보를 불러오지 못했어요.");
}

export async function stayReviews(lodgingId: string, signal: AbortSignal) {
  return requestData(await api.GET("/lodging/properties/{lodgingId}/reviews", { params: { path: { lodgingId } }, signal }),
    "리뷰를 불러오지 못했어요.");
}

export async function stopMatches(q: string, signal: AbortSignal) {
  return requestData(await api.GET("/transport/stops", { params: { query: { q } }, signal }), "정류장을 불러오지 못했어요.").items;
}

export async function tripResults(query: { from: string; to: string; date: string; passengers: number }, signal: AbortSignal) {
  return requestData(await api.GET("/transport/trips", { params: { query }, signal }), "교통편을 불러오지 못했어요.").items;
}

export async function routeDetail(routeId: string, signal: AbortSignal) {
  const result = await api.GET("/transport/routes/{routeId}", { params: { path: { routeId } }, signal });
  if (result.response.status === 404) return undefined;
  return requestData(result, "경로를 불러오지 못했어요.");
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof RequestFailure ? error.message : fallback;
}
