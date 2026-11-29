import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

export async function mockBrowser(t, options = {}, { backForwardCache = false } = {}) {
  process.env.VITE_USE_MOCK = "true";
  const cacheDir = await mkdtemp(resolve(tmpdir(), "tourist-e2e-"));
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    cacheDir,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
  });
  t.after(async () => {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  await server.listen();
  const { port } = server.httpServer.address();
  const browser = await chromium.launch(backForwardCache
    ? { channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] }
    : {});
  t.after(() => browser.close());
  const context = await browser.newContext({
    baseURL: "http://127.0.0.1:" + port, viewport: { width: 1440, height: 900 }, ...options,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  return { context, page };
}

export async function capture(page, name) {
  const output = process.env.TOURIST_E2E_CAPTURES;
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled", fullPage: true });
}
