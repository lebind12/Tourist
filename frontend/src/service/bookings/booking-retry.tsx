import { useEffect, useRef, useState } from "react";

export function useSecondsUntil(until?: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until === undefined || until <= Date.now()) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [until]);
  return until === undefined ? 0 : Math.max(0, Math.ceil((until - Math.max(now, Date.now())) / 1000));
}

export function useRequestScope() {
  const scope = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);
  return scope;
}

export function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export type RunRequest = <T extends { response: Response }>(run: () => Promise<T>) => Promise<T>;

export async function retryAtCapacity<T extends { response: Response }>(
  run: () => Promise<T>, signal: AbortSignal, setRetryAt: (value?: number) => void,
): Promise<T> {
  try {
    signal.throwIfAborted();
    let result = await run();
    while (result.response.status === 429) {
      const retryAfter = result.response.headers.get("Retry-After");
      if (!retryAfter) return result;
      const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      if (!Number.isFinite(delay) || delay > 2_147_483_647) return result;
      const duration = Math.max(1000, delay);
      setRetryAt(Date.now() + duration);
      await wait(duration, signal);
      result = await run();
    }
    return result;
  } finally {
    if (!signal.aborted) setRetryAt();
  }
}

export function CapacityNotice({ retryAt, compact = false }: { retryAt: number; compact?: boolean }) {
  const seconds = useSecondsUntil(retryAt);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (!compact) heading.current?.focus({ preventScroll: true }); }, [compact]);
  return <section className={compact ? undefined : "booking-ready checkout-capacity"}>
    {compact ? <p>예약 요청이 몰리고 있어요</p>
      : <h1 tabIndex={-1} ref={heading}>예약 요청이 몰리고 있어요</h1>}
    <p role="status">{seconds ? "잠시 후 자동으로 다시 시도할게요." : "예약 요청을 다시 보내고 있어요."}</p>
    {seconds > 0 && <p className="checkout-countdown" role="timer" aria-label="다시 시도까지 남은 시간">{seconds}<span>초</span></p>}
  </section>;
}
