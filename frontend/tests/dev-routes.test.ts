import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

let server: ViteDevServer | undefined;
let cacheDir: string | undefined;
let origin: string;

beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "tourist-dev-routes-"));
  server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    cacheDir,
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") {
    throw new Error("Vite did not open a TCP port");
  }
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

it.each([
  { path: "/", entry: "service" },
  { path: "/lodging/1/rooms", entry: "service" },
  { path: "/holiday/123/wait", entry: "holiday" },
  { path: "/admin/chat", entry: "admin" },
])("serves the $entry HTML at $path", async ({ path, entry }) => {
  const response = await fetch(`${origin}${path}`, {
    headers: { Accept: "text/html" },
  });

  expect(response.status).toBe(200);
  expect(await response.text()).toContain(`/src/${entry}/main.tsx`);
});

it.each([
  { path: "/holiday/data.json", accept: "text/html" },
  { path: "/holiday/123/wait", accept: "*/*" },
  { path: "/lodging/1/rooms", accept: "application/json" },
  { path: "/src/missing", accept: "text/html" },
])("does not serve HTML for $path with Accept: $accept", async ({ path, accept }) => {
  const response = await fetch(`${origin}${path}`, { headers: { Accept: accept } });

  expect(response.status).toBe(404);
  expect(response.headers.get("content-type") ?? "").not.toContain("text/html");
});
