const development = import.meta.env.DEV && import.meta.env.MODE !== "production";
const mode = import.meta.env.VITE_USE_MOCK;
export const mockEnabled = development && mode === "true";
export const usesMockSupport = development
  && (mode === "true" || (mode === "false" && !import.meta.env.VITE_SUPPORT_PROXY_TARGET));

export async function startMocking(): Promise<void> {
  if (!development) return;
  if (mode !== "true" && mode !== "false") return;
  const { worker } = await import("./browser");
  await worker.start({
    onUnhandledRequest(request, print) {
      if (mode === "true" && new URL(request.url).pathname.startsWith("/api/")) print.error();
    },
  });
}
