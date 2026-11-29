import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const { privateKey, publicKey } = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(publicKey), kid: "local-test", alg: "ES256" };
const routes: Array<{ method: string | undefined; path: string | undefined; authorization: string | undefined }> = [];
const upstreams: Server[] = [];
let frontend: ViteDevServer | undefined;
let origin: string;

async function listen(server: Server) {
  upstreams.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP address");
  return `http://127.0.0.1:${address.port}`;
}

function session(role: string, audience = "support-admin", expiration = "15m") {
  return new SignJWT({ role, display_name: "관리자" })
    .setProtectedHeader({ alg: "ES256", kid: "local-test" })
    .setIssuer("tourist-member").setAudience(audience).setSubject(randomUUID())
    .setJti(randomUUID()).setIssuedAt().setExpirationTime(expiration).sign(privateKey);
}

beforeAll(async () => {
  const booking = await listen(createServer((req, res) => {
    if (req.url !== "/member/.well-known/jwks.json") { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
  }));
  const upstream = await listen(createServer((req, res) => {
    routes.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
    req.resume();
    req.on("end", () => res.writeHead(200, { "Content-Type": "application/json" }).end("{}"));
  }));
  vi.stubEnv("VITE_TRAFFIC_LOCAL_ADMIN", "true");
  vi.stubEnv("VITE_API_PROXY_TARGET", booking);
  vi.stubEnv("VITE_QUEUE_PROXY_TARGET", upstream);
  vi.stubEnv("TOURIST_LOCAL_CROWD_URL", upstream);
  vi.stubEnv("CROWD_PUBLIC_TOKEN", "test-demo");
  vi.stubEnv("CROWD_ADMIN_TOKEN", "test-owner");
  vi.stubEnv("TOURIST_QUEUE_LOCAL_ADMIN_TOKEN", "test-monitor");
  const probe = createServer();
  const probeOrigin = await listen(probe);
  await new Promise<void>((done) => probe.close(() => done()));
  frontend = await createViteServer({
    root: resolve(import.meta.dirname, ".."),
    server: { host: "127.0.0.1", port: Number(new URL(probeOrigin).port), strictPort: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await frontend.listen();
  const address = frontend.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Expected a frontend TCP address");
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await frontend?.close();
  await Promise.all(upstreams.map((server) => new Promise<void>((done) => server.close(() => done()))));
  vi.unstubAllEnvs();
});

const current = "/api/admin/traffic/runs/current";
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

it("routes verified admin sessions using only the upstream credential for their role", async () => {
  const demo = auth(await session("DEMO"));
  const owner = auth(await session("OWNER"));
  expect((await fetch(origin + current, { headers: demo })).status).toBe(200);
  expect((await fetch(origin + "/api/admin/traffic/runs", { method: "POST", headers: owner, body: "{}" })).status).toBe(200);
  expect((await fetch(origin + "/api/admin/queue", { headers: owner })).status).toBe(200);
  expect(routes.splice(0)).toEqual([
    { method: "GET", path: "/admin/traffic/runs/current", authorization: "Bearer test-demo" },
    { method: "POST", path: "/admin/traffic/runs", authorization: "Bearer test-owner" },
    { method: "GET", path: "/admin/queue", authorization: "Bearer test-monitor" },
  ]);
});

it("rejects missing, internal, expired, and non-admin credentials before reaching the upstream", async () => {
  const [header, , signature] = (await session("DEMO")).split(".");
  const forgedPayload = Buffer.from(JSON.stringify({ role: "OWNER" })).toString("base64url");
  for (const headers of [
    {}, auth("test-owner"), auth(await session("OWNER", "member")),
    auth(await session("OWNER", "support-admin", "1s ago")), auth(await session("MEMBER")),
    auth(`${header}.${forgedPayload}.${signature}`),
  ]) {
    const response = await fetch(origin + current, { headers });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "ADMIN_AUTH_REQUIRED" });
  }
  expect(routes).toHaveLength(0);
});

it("keeps the local credentials out of the browser environment and excludes internal routes", async () => {
  const response = await fetch(origin + "/src/admin/AdminApp.tsx");
  expect(response.status).toBe(200);
  expect(await response.text()).not.toMatch(/test-(demo|owner|monitor)/);
  const headers = auth(await session("OWNER"));
  expect((await fetch(origin + "/api/internal/queue/state", { headers })).status).toBe(404);
  expect(routes).toHaveLength(0);
});
