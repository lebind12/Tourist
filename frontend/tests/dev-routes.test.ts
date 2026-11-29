import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

let server: ViteDevServer | undefined;
let cacheDir: string | undefined;
let origin: string;
const upstreams: Server[] = [];

async function upstreamOrigin(name: string): Promise<string> {
  const upstream = createHttpServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ upstream: name, path: request.url }));
  });
  upstreams.push(upstream);
  await new Promise<void>((done, reject) => {
    upstream.once("error", reject);
    upstream.listen(0, "127.0.0.1", done);
  });
  const address = upstream.address();
  if (!address || typeof address === "string") {
    throw new Error("Test upstream did not open a TCP port");
  }
  return `http://127.0.0.1:${address.port}`;
}

beforeAll(async () => {
  const [project, support, queue, booking] = await Promise.all(
    ["project", "support", "queue", "booking"].map(upstreamOrigin),
  );
  vi.stubEnv("VITE_PROJECT_RAG_PROXY_TARGET", project);
  vi.stubEnv("VITE_SUPPORT_PROXY_TARGET", support);
  vi.stubEnv("VITE_QUEUE_PROXY_TARGET", queue);
  vi.stubEnv("VITE_API_PROXY_TARGET", booking);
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
  await Promise.all(upstreams.map((upstream) => new Promise<void>((done) => upstream.close(() => done()))));
  vi.unstubAllEnvs();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

it.each([
  { path: "/", entry: "service" },
  { path: "/project", entry: "service" },
  { path: "/project/source?path=docs%2Fadr%2F0008.md", entry: "service" },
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

it.each([
  ["/api/project/search?q=ADR%200011", "project", "/project/search?q=ADR%200011"],
  ["/api/project?view=all", "project", "/project?view=all"],
  ["/api/support/conversations", "support", "/support/conversations"],
  ["/api/admin/queue", "queue", "/admin/queue"],
  ["/api/lodging/search", "booking", "/lodging/search"],
  ["/api/project-other", "booking", "/project-other"],
  ["/api?view=all", "booking", "/?view=all"],
])("proxies %s to %s", async (path, upstream, targetPath) => {
  const response = await fetch(`${origin}${path}`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ upstream, path: targetPath });
});
