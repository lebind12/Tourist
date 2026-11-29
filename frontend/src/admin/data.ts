import { useEffect, useState } from "react";
import { createApiClient } from "../api/client";
import type { components } from "../api/schema";

export type AdminSchemas = components["schemas"];
export type AdminApi = ReturnType<typeof createApiClient>;

export const trafficPresetLabels = {
  NORMAL: "보통", BUSY: "혼잡", OPENING: "오픈 직후", CUSTOM: "세부 설정",
} satisfies Record<AdminSchemas["AdminTrafficRun"]["preset"], string>;

export class AdminRequestError extends Error {
  constructor(readonly code: string) { super(code); }
}

export function readAdmin<T>({ data, error, response }: {
  data?: T; error?: { code?: string }; response: Response;
}): T {
  if (data === undefined) throw new AdminRequestError(error?.code ?? String(response.status));
  return data;
}

type Resource<T> = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; data: T; stale: boolean };

export function useAdminData<T>(load: (signal: AbortSignal) => Promise<T>, poll?: number | ((data: T) => number)) {
  const [resource, setResource] = useState<Resource<T>>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timeout: number | undefined;
    let delay = typeof poll === "number" ? poll : 2000;
    async function update() {
      try {
        const data = await load(controller.signal);
        if (controller.signal.aborted) return;
        setResource({ kind: "ready", data, stale: false });
        if (typeof poll === "function") delay = poll(data);
      } catch {
        if (controller.signal.aborted) return;
        setResource((current) => current.kind === "ready" ? { ...current, stale: true } : { kind: "failed" });
      }
      if (poll !== undefined) timeout = window.setTimeout(update, delay);
    }
    void update();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [load, poll, revision]);
  return { resource, refresh: (reset = false) => {
    if (reset === true) setResource({ kind: "loading" });
    setRevision((value) => value + 1);
  } };
}

export const int = new Intl.NumberFormat("ko-KR");
export const percent = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });
export const seoulClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const seoulDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
export const clock = (value: string) => seoulClock.format(new Date(value));
export const date = (value: string) => seoulDate.format(new Date(value)).replaceAll("-", ".");
export const calendarDate = (value: string) => value.replaceAll("-", ".");
export const won = (value: number) => `${int.format(value)}원`;
