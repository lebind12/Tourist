import { resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

let server: ViteDevServer | undefined;
let origin: string;

beforeAll(async () => {
  server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    server: { host: "127.0.0.1", port: 0, hmr: false },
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
});

it("serves the holiday entry at a nested HTML route", async () => {
  const response = await fetch(`${origin}/holiday/123/wait`, {
    headers: { Accept: "text/html" },
  });

  expect(response.status).toBe(200);
  expect(await response.text()).toContain('/src/holiday/main.tsx');
});

it.each([
  { path: "/holiday/data.json", accept: "text/html" },
  { path: "/holiday/123/wait", accept: "*/*" },
])("does not serve HTML for $path with Accept: $accept", async ({ path, accept }) => {
  const response = await fetch(`${origin}${path}`, { headers: { Accept: accept } });

  expect(response.status).toBe(404);
  expect(response.headers.get("content-type") ?? "").not.toContain("text/html");
});
