import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const { privateKey, publicKey } = await generateKeyPair("ES256");
const rotated = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(publicKey), kid: "local-test", alg: "ES256" };
const rotatedJwk = { ...await exportJWK(rotated.publicKey), kid: "rotated", alg: "ES256" };
let publishedKeys = [jwk];
let jwksFetches = 0;
const routes: Array<{ method: string | undefined; path: string | undefined; authorization: string | undefined }> = [];
const upstreams: Server[] = [];
let frontend: ViteDevServer | undefined;
let service: Server;
let jwksUnavailable = false;
let upstreamHangs = false;
let origin: string;

async function listen(server: Server) {
  upstreams.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP address");
  return `http://127.0.0.1:${address.port}`;
}

function session(role: string, audience = "support-admin", lifetime = 900, skew = 0, key = jwk.kid) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "ES256", kid: key })
    .setIssuer("tourist-member").setAudience(audience).setSubject(randomUUID())
    .setJti(randomUUID()).setIssuedAt(now + skew).setExpirationTime(now + lifetime).sign(key === jwk.kid ? privateKey : rotated.privateKey);
}

beforeAll(async () => {
  const booking = await listen(createServer((req, res) => {
    if (req.url !== "/member/.well-known/jwks.json") { res.writeHead(404).end(); return; }
    jwksFetches++;
    if (jwksUnavailable) { res.writeHead(503).end(); return; }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ keys: publishedKeys }));
  }));
  service = createServer((req, res) => {
    routes.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
    req.resume();
    if (!upstreamHangs) req.on("end", () => res.writeHead(200, { "Content-Type": "application/json" }).end("{}"));
  });
  const upstream = await listen(service);
  const queue = await listen(createServer((req, res) => {
    routes.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
    res.writeHead(200, { "Content-Type": "application/json" }).end('{"waiting":{"actual":1,"simulated":0}}');
  }));
  vi.stubEnv("VITE_TRAFFIC_LOCAL_ADMIN", "true");
  vi.stubEnv("VITE_API_PROXY_TARGET", booking);
  vi.stubEnv("VITE_QUEUE_PROXY_TARGET", queue);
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

it("retries unavailable keys after five seconds and keeps sessions valid through key rotation", async () => {
  const dateNow = Date.now.bind(Date);
  let offset = 0;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => dateNow() + offset);
  const first = auth(await session("OWNER"));
  try {
    jwksUnavailable = true;
    const response = await fetch(origin + current, { headers: first });
    expect(response.status).toBe(503);
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
    expect(await response.json()).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    const monitor = await fetch(origin + "/api/admin/queue", { headers: first });
    expect(monitor.status).toBe(503);
    expect(await monitor.json()).toMatchObject({ code: "ADMIN_JWKS_UNAVAILABLE" });
    expect(routes).toHaveLength(0);
    expect(jwksFetches).toBe(1);

    jwksUnavailable = false;
    offset = 4000;
    expect((await fetch(origin + current, { headers: first })).status).toBe(503);
    expect(jwksFetches).toBe(1);
    offset = 5000;
    expect((await fetch(origin + current, { headers: first })).status).toBe(200);

    publishedKeys = [jwk, rotatedJwk];
    const second = auth(await session("OWNER", "support-admin", 900, 0, rotatedJwk.kid));
    expect((await fetch(origin + current, { headers: second })).status).toBe(200);
    expect((await fetch(origin + current, { headers: first })).status).toBe(200);
    expect(jwksFetches).toBe(3);
  } finally {
    clock.mockRestore();
    jwksUnavailable = false;
    routes.length = 0;
  }
});

it("distinguishes unknown traffic paths from disallowed methods", async () => {
  const response = await fetch(origin + current, { method: "HEAD" });
  expect(response.status).toBe(405);
  expect(response.headers.get("Allow")).toBe("GET");
  expect((await fetch(origin + current + "/")).status).toBe(404);
  expect(routes).toHaveLength(0);
});

it("routes verified admin sessions using only the upstream credential for their role", async () => {
  const demo = auth(await session("DEMO", "support-admin", 900, 29));
  const owner = auth(await session("OWNER"));
  expect((await fetch(origin + current, { headers: demo })).status).toBe(200);
  expect((await fetch(origin + "/api/admin/traffic/runs", { method: "POST", headers: owner, body: "{}" })).status).toBe(200);
  const query = "?eventId=seollal%2Bextra&eventId=another+event";
  expect((await fetch(origin + "/api/admin/queue" + query, { headers: owner })).status).toBe(200);
  expect(routes.splice(0)).toEqual([
    { method: "GET", path: "/admin/traffic/runs/current", authorization: "Bearer test-demo" },
    { method: "POST", path: "/admin/traffic/runs", authorization: "Bearer test-owner" },
    { method: "GET", path: "/admin/queue" + query, authorization: "Bearer test-monitor" },
  ]);
});

it("blocks queue monitor subpaths before reaching any upstream", async () => {
  const headers = auth(await session("OWNER"));
  for (const path of ["/api/admin/queue/", "/api/admin/queue/stream"]) {
    expect((await fetch(origin + path, { headers })).status).toBe(404);
  }
  expect(routes.splice(0)).toEqual([]);
});

it("rejects missing, internal, expired, and non-admin credentials before reaching the upstream", async () => {
  const [header, , signature] = (await session("DEMO")).split(".");
  const forgedPayload = Buffer.from(JSON.stringify({ role: "OWNER" })).toString("base64url");
  for (const headers of [
    {}, auth("test-owner"), auth(await session("OWNER", "member")),
    auth(await session("OWNER", "support-admin", -1)), auth(await session("MEMBER")),
    auth(await session("OWNER", "support-admin", 960)),
    auth(await session("OWNER", "support-admin", 900, 45)),
    auth(`${header}.${forgedPayload}.${signature}`),
  ]) {
    const response = await fetch(origin + current, { headers });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "ADMIN_AUTH_REQUIRED" });
  }
  expect(routes).toHaveLength(0);
});

it("verifies the shared admin JWT cases", async () => {
  const cases: Array<{ name: string; claims: Record<string, unknown>; accepted: boolean }> = JSON.parse(
    readFileSync(new URL("../../contracts/fixtures/admin-jwt.json", import.meta.url), "utf8"),
  );
  for (const testCase of cases) {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: "tourist-member", aud: "support-admin", role: "OWNER", sub: randomUUID(), jti: randomUUID(),
      iat: now, exp: now + 900, display_name: "Owner",
    };
    for (const [name, value] of Object.entries(testCase.claims)) {
      if (value === null) delete claims[name];
      else claims[name] = typeof value === "number" ? now + value : value;
    }
    const token = await new SignJWT(claims).setProtectedHeader({ alg: "ES256", kid: jwk.kid }).sign(privateKey);
    const response = await fetch(origin + current, { headers: auth(token) });
    expect(response.status, testCase.name).toBe(testCase.accepted ? 200 : 401);
  }
  routes.length = 0;
});

it("keeps the local credentials out of the browser environment and excludes internal routes", async () => {
  const response = await fetch(origin + "/src/admin/AdminApp.tsx");
  expect(response.status).toBe(200);
  expect(await response.text()).not.toMatch(/test-(demo|owner|monitor)/);
  const headers = auth(await session("OWNER"));
  expect((await fetch(origin + "/api/internal/queue/state", { headers })).status).toBe(404);
  expect(routes).toHaveLength(0);
});

it("returns a gateway error when the upstream hangs past the configured deadline", async () => {
  upstreamHangs = true;
  try {
    const response = await fetch(origin + current, {
      headers: auth(await session("OWNER")), signal: AbortSignal.timeout(11000),
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(routes.splice(0)).toHaveLength(1);
  } finally {
    upstreamHangs = false;
  }
}, 12000);

it("still reads the monitor directly from queue-app when crowd is down", async () => {
  await new Promise<void>((done) => service.close(() => done()));
  const response = await fetch(origin + current, { headers: auth(await session("OWNER")) });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  const queue = await fetch(origin + "/api/admin/queue", { headers: auth(await session("OWNER")) });
  expect(queue.status).toBe(200);
  expect(await queue.json()).toEqual({ waiting: { actual: 1, simulated: 0 } });
  expect(routes.splice(0)).toEqual([{ method: "GET", path: "/admin/queue", authorization: "Bearer test-monitor" }]);
});
