import { createApiClient } from "../api/client";
import type { components } from "../api/schema";

type Schemas = components["schemas"];
export type HolidayEvent = Schemas["HolidayEvent"];
export type Ticket = Schemas["HolidayQueueTicket"];
export type Position = Schemas["HolidayQueuePosition"];
export type Admission = Schemas["HolidayAdmission"];
export type Trip = Schemas["HolidayTrip"];
export type Seat = Schemas["HolidaySeat"];
export type Coach = Schemas["HolidayCoach"];
export type SeatReference = Schemas["HolidaySeatSelection"];
export type SeatMap = Schemas["HolidaySeatMap"];
export type Hold = Schemas["HolidayHold"];
export type Member = Schemas["MemberProfile"];
export type Failure = "expired" | "other-window" | "sold-out";

export const holidayApi = createApiClient();

export const number = new Intl.NumberFormat("ko-KR");
const day = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" });
const dayTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit", hour12: true });
const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const dayLabel = (value: string) => day.format(new Date(value));
export const clock = (value: string) => time.format(new Date(value));
export const openingLabel = (value: string) => `${dayLabel(value)} ${dayTime.format(new Date(value))}`;
