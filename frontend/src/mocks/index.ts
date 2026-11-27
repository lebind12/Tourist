export async function startMocking(): Promise<void> {
  if (import.meta.env.MODE !== "production" && import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true") {
    const { worker } = await import("./browser");
    await worker.start({ onUnhandledRequest: "bypass" });
  }
}
