import { createServer as createHttpServer, type Server } from "node:http";
import { resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

let server: ViteDevServer | undefined;
let origin: string;
const httpServers: Server[] = [];

async function listen(httpServer: Server) {
  httpServers.push(httpServer);
  await new Promise<void>((done, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", done);
  });
  const address = httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not open a TCP port");
  }
  return `http://127.0.0.1:${address.port}`;
}

function upstreamOrigin(name: string) {
  return listen(createHttpServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ upstream: name, path: request.url }));
  }));
}

beforeAll(async () => {
  const [rag, existingApi] = await Promise.all([
    upstreamOrigin("rag"),
    upstreamOrigin("existing"),
  ]);
  vi.stubEnv("VITE_PROJECT_RAG_PROXY_TARGET", rag);
  vi.stubEnv("VITE_API_PROXY_TARGET", existingApi);
  server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  origin = await listen(createHttpServer(server.middlewares));
});

afterAll(async () => {
  await server?.close();
  vi.unstubAllEnvs();
  await Promise.all(
    httpServers.map((httpServer) => new Promise<void>((done) => httpServer.close(() => done()))),
  );
});

it.each([
  { path: "/", entry: "service" },
  { path: "/project", entry: "service" },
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
  ["/api/project/search?q=ADR%200011", "rag", "/project/search?q=ADR%200011"],
  ["/api/project?view=all", "rag", "/project?view=all"],
  ["/api/lodging/search", "existing", "/lodging/search"],
  ["/api/project-other", "existing", "/project-other"],
  ["/api?view=all", "existing", "/?view=all"],
])("proxies %s to %s", async (path, upstream, targetPath) => {
  const response = await fetch(`${origin}${path}`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ upstream, path: targetPath });
});
