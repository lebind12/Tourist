export const mockEnabled = import.meta.env.MODE !== "production" && import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true";

export async function startMocking(): Promise<void> {
  if (mockEnabled) {
    const { worker } = await import("./browser");
    await worker.start({
      onUnhandledRequest(request, print) {
        if (new URL(request.url).pathname.startsWith("/api/")) {
          print.error();
        }
      },
    });
  }
}
