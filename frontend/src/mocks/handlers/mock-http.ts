import { bypass, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { digest, withAuthState } from "./member-auth-state";

export type Schemas = components["schemas"];

const titles = {
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found",
  409: "Conflict", 410: "Gone", 429: "Too Many Requests", 503: "Service Unavailable",
};

export function problem(status: keyof typeof titles, code: string, detail?: string, options?: {
  headers?: HeadersInit;
  alternatives?: Schemas["CartProblem"]["alternatives"];
  reservationId?: string;
  holidayEventId?: Schemas["CartProblem"]["holidayEventId"];
}) {
  const { headers: extraHeaders, ...fields } = options ?? {};
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/problem+json");
  if (code === "INVALID_TOKEN") headers.set("WWW-Authenticate", 'Bearer error="invalid_token"');
  return HttpResponse.json({ type: "about:blank", title: titles[status], status, code, detail, ...fields }, { status, headers });
}

export const noContent = () => new HttpResponse(null, { status: 204 });

export async function mockMember(request: Request) {
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "");
  if (!bearer) return;
  if (import.meta.env.VITE_USE_MOCK === "false") {
    const profile = await fetch(bypass(new URL("/api/member/me", request.url), {
      headers: { Authorization: bearer[0] }, signal: request.signal,
    })).catch(() => undefined);
    if (profile?.ok) return profile.json() as Promise<Schemas["MemberProfile"]>;
    return;
  }
  const key = await digest(bearer[1]);
  const token = await withAuthState((state) => state.accessTokens.get(key));
  if (token && token.expiresAt > Date.now()) return token.member;
}

export async function requestObject(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
}

export async function textField(request: Request, name: string, limit: number) {
  const body = await requestObject(request);
  if (!body || Object.keys(body).length !== 1) return;
  const value = body[name];
  if (typeof value !== "string") return;
  const text = value.trim();
  if (text.length && [...text].length <= limit) return text;
}

export function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function isInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

export const dayMs = 86_400_000;
export { seoulCalendarDay as today } from "../../common/seoul-date";

export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / dayMs;
}

export const atSeoul = (date: string, time: string) => date + "T" + time + ":00+09:00";
