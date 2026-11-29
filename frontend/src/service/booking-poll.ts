export const BOOKING_POLL_MS = 30_000;

export function pollBooking(load: (signal: AbortSignal) => Promise<void>, interval?: number) {
  const controller = new AbortController();
  let timer: number | undefined;
  async function run() {
    await load(controller.signal);
    if (!controller.signal.aborted && interval !== undefined) timer = window.setTimeout(() => void run(), interval);
  }
  void run();
  return () => {
    controller.abort();
    window.clearTimeout(timer);
  };
}
