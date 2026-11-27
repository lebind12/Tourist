import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import type { components } from "../src/api/schema";
import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";

const origin = "https://localhost";
const server = setupServer(...memberAuthHandlers);
let session: typeof import("../src/common/auth/session").authSession;
let createAuthedClient: typeof import("../src/common/auth/client").createAuthedClient;
const writeLocalStorage = vi.fn();
const writeSessionStorage = vi.fn();
const paths: string[] = [];

beforeAll(async () => {
  const NativeRequest = Request;
  vi.stubGlobal("Request", class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, origin) : input, init);
    }
  });
  server.listen({ onUnhandledRequest: "error" });
  server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
  ({ authSession: session } = await import("../src/common/auth/session"));
  ({ createAuthedClient } = await import("../src/common/auth/client"));
  // MSW owns this one setItem key for simulated cookies. All app writes still hit the spies.
  vi.stubGlobal("localStorage", new Proxy({}, { set: writeLocalStorage.mockReturnValue(true),
    get: (_, key) => key === "setItem"
      ? (name: string, value: string) => { if (name !== "__msw-cookie-store__") writeLocalStorage(name, value); }
      : undefined }));
  vi.stubGlobal("sessionStorage", new Proxy({}, { set: writeSessionStorage.mockReturnValue(true),
    get: (_, key) => key === "setItem" ? writeSessionStorage : undefined }));
});

beforeEach(async () => {
  await resetMemberAuthMock(origin);
  paths.length = 0;
  writeLocalStorage.mockClear();
  writeSessionStorage.mockClear();
});

afterEach(() => {
  session?.clear();
  server.resetHandlers();
  vi.restoreAllMocks();
});

afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

async function logIn() {
  const response = await fetch(`${origin}/api/member/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@tourist.dev", password: "tourist-demo" }),
  });
  expect(response.status).toBe(200);
  const data: components["schemas"]["MemberAuthSession"] = await response.json();
  session.setSession(data);
  return data;
}

it("restoreUsesRefreshCookie", async () => {
  const initial = await logIn();
  session.clear();
  expect(session.getAccessToken()).toBeNull();
  expect(await session.restore()).toEqual(initial.member);
  expect(session.getAccessToken()).toEqual(expect.any(String));
  expect(session.getAccessToken()).not.toBe(initial.accessToken);
});

it("refreshIsSingleFlight", async () => {
  await logIn();
  const results = await Promise.all([session.refresh(), session.refresh(), session.refresh()]);
  expect(results[0]).toMatchObject({ member: { email: "demo@tourist.dev" } });
  expect(results).toEqual([results[0], results[0], results[0]]);
  expect(paths.filter((path) => path === "/api/member/auth/refresh")).toHaveLength(1);
});

it("retriesOnceAfterInvalidToken", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const initial = await logIn();
  clock.mockReturnValue(now + 900_000);

  const { data, response } = await createAuthedClient().GET("/member/me");
  expect(response.status).toBe(200);
  expect(data).toEqual(initial.member);
  expect(paths.slice(1)).toEqual(["/api/member/me", "/api/member/auth/refresh", "/api/member/me"]);
});

it("stops after a second 401", async () => {
  await logIn();
  server.use(http.get("*/api/member/me", () => HttpResponse.json({
    type: "about:blank", title: "Unauthorized", status: 401, code: "INVALID_TOKEN",
  }, { status: 401, headers: { "Content-Type": "application/problem+json" } })));

  const { response } = await createAuthedClient().GET("/member/me");
  expect(response.status).toBe(401);
  expect(paths.slice(1)).toEqual(["/api/member/me", "/api/member/auth/refresh", "/api/member/me"]);
});

it("logOutClearsSession", async () => {
  await logIn();
  await session.logOut();
  expect(session.getAccessToken()).toBeNull();
  expect(await session.restore()).toBeNull();
});

it("neverWritesWebStorage", async () => {
  await logIn();
  session.clear();
  expect(await session.restore()).toMatchObject({ email: "demo@tourist.dev" });
  expect((await createAuthedClient().GET("/member/me")).response.status).toBe(200);
  await session.logOut();
  expect(await session.restore()).toBeNull();
  expect(writeLocalStorage).not.toHaveBeenCalled();
  expect(writeSessionStorage).not.toHaveBeenCalled();
});
