export const BOOKING_POLL_MS = 30_000;

export function pollBooking(load: (signal: AbortSignal) => Promise<void>, interval?: number | (() => number)) {
  const controller = new AbortController();
  let timer: number | undefined;
  async function run() {
    await load(controller.signal);
    if (controller.signal.aborted || interval === undefined) return;
    const delay = typeof interval === "function" ? interval() : interval;
    timer = window.setTimeout(() => void run(), delay);
  }
  void run();
  return () => {
    controller.abort();
    window.clearTimeout(timer);
  };
}
