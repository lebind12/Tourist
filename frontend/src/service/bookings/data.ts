import { useEffect, useRef, useState } from "react";
import { retryAtCapacity, type RunRequest } from "./booking-retry";
import { createApiClient } from "../../api/client";
import { BOOKING_POLL_MS, pollBooking } from "../booking-poll";
import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";

type Schemas = components["schemas"];
export type CartItem = Schemas["CartItem"];
export type CartDraft = Schemas["CartDraft"];
export type CartItems = Schemas["CartItems"];
export type Reservation = Schemas["CartReservation"];
export type Cancellation = Schemas["CartCancellation"];
export type CancellationQuote = Schemas["CartCancellationQuote"];
export type Period = "UPCOMING" | "PAST";
export const bookingApi = createAuthedClient();
export const transportApi = createApiClient();

export class RequestFailure extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

const cartErrors: Partial<Record<Schemas["CartProblem"]["code"], string>> = {
  DUPLICATE_ITEM: "이미 담긴 항목이에요.",
  BOOKING_IN_PROGRESS: "진행 중인 예약이 있어요. 결제를 마치거나 예약이 풀린 뒤 변경해 주세요.",
  ITEM_IN_PAST: "이용 날짜가 지난 항목은 예약을 시작할 수 없어요.",
  ITEM_NOT_FOUND: "장바구니 항목을 찾을 수 없어요. 목록을 다시 확인해 주세요.",
  RESERVATION_SYNCING: "예약 내역을 반영하고 있어요. 잠시 뒤 자동으로 갱신돼요.",
  RESERVATION_NOT_FOUND: "예약을 찾을 수 없어요. 내 예약 목록을 다시 확인해 주세요.",
  NOT_CANCELLABLE: "지금은 취소할 수 없는 예약이에요. 예약 상태를 확인해 주세요.",
  HOLIDAY_ONLY: "이 운행편은 명절 특별 예매에서만 예약할 수 있어요.",
  BOOKING_ACTIVE: "이미 진행 중인 예약이 있어요. 현재 예약을 확인해 주세요.",
};

export function holidayOnlyHref(problem?: Pick<Schemas["CartProblem"], "code" | "holidayEventId">
  | Pick<Schemas["TransportBookingProblem"], "code" | "holidayEventId">) {
  if (problem?.code !== "HOLIDAY_ONLY") return;
  const id = problem.holidayEventId;
  if (typeof id !== "string" || !id.trim() || id === "." || id === "..") return;
  return "/holiday/" + encodeURIComponent(id);
}

export function requestFailure({ error, response }: { error?: unknown; response: Response }, fallback: string) {
  if (response.status === 429) return new RequestFailure(429, "예약 요청이 몰리고 있어요. 잠시 뒤 다시 시도해 주세요.");
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const message = typeof code === "string" && Object.hasOwn(cartErrors, code)
    ? cartErrors[code as Schemas["CartProblem"]["code"]] : undefined;
  return new RequestFailure(response.status, message ?? fallback, typeof code === "string" ? code : undefined);
}

export function requestData<T>(result: { data?: T; error?: unknown; response: Response }, message: string): T {
  if (result.data === undefined) throw requestFailure(result, message);
  return result.data;
}

type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; message: string; notFound: boolean };

export function useBookingData<T>(load: (signal: AbortSignal, run: RunRequest) => Promise<T>, interval?: number) {
  const [result, setResult] = useState<Resource<T>>({ state: "loading" });
  const [retryAt, setRetryAt] = useState<number>();
  const [revision, setRevision] = useState(0);
  const syncingSince = useRef<number | undefined>(undefined);
  useEffect(() => {
    let first = true;
    setResult({ state: "loading" });
    setRetryAt(undefined);
    const syncingLong = () => syncingSince.current !== undefined
      && Date.now() - syncingSince.current >= BOOKING_POLL_MS;
    const nextInterval = interval === undefined ? undefined : () =>
      syncingLong() ? Math.max(interval, 2 * BOOKING_POLL_MS) : interval;
    return pollBooking(async (signal) => {
      try {
        const data = await load(signal, (request) => retryAtCapacity(request, signal, setRetryAt));
        if (!signal.aborted) {
          syncingSince.current = undefined;
          setResult({ state: "ready", data });
        }
      } catch (error: unknown) {
        if (signal.aborted) return;
        if (error instanceof RequestFailure && error.code === "RESERVATION_SYNCING") {
          syncingSince.current ??= Date.now();
          setResult({ state: "error", notFound: false, message: syncingLong()
            ? "반영이 늦어지고 있어요. 잠시 뒤 다시 확인하거나 고객센터에 문의해 주세요."
            : error.message });
        } else if (first || syncingSince.current !== undefined) {
          syncingSince.current = undefined;
          setResult({ state: "error",
            message: error instanceof RequestFailure ? error.message : "잠시 문제가 생겼어요. 다시 시도해 주세요.",
            notFound: error instanceof RequestFailure && error.status === 404,
          });
        }
      } finally {
        first = false;
      }
    }, nextInterval);
  }, [load, revision, interval]);
  function retry() {
    syncingSince.current = undefined;
    setRevision((n) => n + 1);
  }
  return { result, retryAt, update: (data: T) => setResult({ state: "ready", data }), retry };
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
export const checkoutPath = (id: string) => reservationPath(id) + "/checkout";
export function findReservation(reservation: Reservation) {
  const params = new URLSearchParams({ q: reservation.title });
  if (reservation.kind === "LODGING") params.set("lodgingId", reservation.selection.lodgingId);
  else params.set("routeId", reservation.routeId);
  return "/?" + params;
}
