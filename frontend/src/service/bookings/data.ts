import { useEffect, useState } from "react";
import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";

type Schemas = components["schemas"];
export type CartItem = Schemas["CartItem"];
export type CartDraft = Schemas["CartDraft"];
export type CartItems = Schemas["CartItems"];
export type CartResult = Schemas["CartStartResult"];
export type Reservation = Schemas["CartReservation"];
export type Cancellation = Schemas["CartCancellation"];
export type CancellationQuote = Schemas["CartCancellationQuote"];
export type Period = "UPCOMING" | "PAST";
export const bookingApi = createAuthedClient();
export const transportApi = createApiClient();

export class RequestFailure extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function requestData<T>({ data, response }: { data?: T; response: Response }, message: string): T {
  if (data === undefined) throw new RequestFailure(response.status, message);
  return data;
}

type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; message: string; notFound: boolean };

export function useBookingData<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [result, setResult] = useState<Resource<T>>({ state: "loading" });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult({ state: "loading" });
    void load(controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ state: "ready", data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ state: "error",
        message: error instanceof RequestFailure ? error.message : "잠시 문제가 생겼어요. 다시 시도해 주세요.",
        notFound: error instanceof RequestFailure && error.status === 404,
      });
    });
    return () => controller.abort();
  }, [load, revision]);
  return { result, update: (data: T) => setResult({ state: "ready", data }), retry: () => setRevision((n) => n + 1) };
}

const number = new Intl.NumberFormat("ko-KR");
const day = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const won = (amount: number) => "₩" + number.format(amount);
export const dateLabel = (value: string) => day.format(new Date(value));
export const clockLabel = (value: string) => clock.format(new Date(value));
export const shortDate = (value: string) => value.slice(5, 10).replace("-", "/");
export const bookingKinds = { LODGING: "숙소", TRANSPORT: "교통", HOLIDAY: "명절 승차권" };
export const reservationPath = (id: string) => "/reservations/" + encodeURIComponent(id);
export function findReservation(reservation: Reservation) {
  const params = new URLSearchParams({ q: reservation.title });
  if (reservation.kind === "LODGING") params.set("lodgingId", reservation.selection.lodgingId);
  else params.set("routeId", reservation.routeId);
  return "/?" + params;
}
