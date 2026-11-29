export async function startMocking(): Promise<void> {
  if (!import.meta.env.DEV || import.meta.env.MODE === "production") return;
  const mode = import.meta.env.VITE_USE_MOCK;
  if (mode !== "true" && mode !== "false") return;
  const { worker } = await import("./browser");
  await worker.start({
    onUnhandledRequest(request, print) {
      if (mode === "true" && new URL(request.url).pathname.startsWith("/api/")) print.error();
    },
  });
}
