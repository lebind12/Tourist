import { BroadcastChannel as NodeBroadcastChannel } from "node:worker_threads";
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
const refreshReplies: { status: number; cookie: string | null }[] = [];
const virtualCookies = new Map<string, string>();
const tabChannels: NodeBroadcastChannel[] = [];
const originalNavigator = globalThis.navigator;

beforeAll(async () => {
  const NativeRequest = Request;
  vi.stubGlobal("Request", class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, origin) : input, init);
    }
  });
  server.listen({ onUnhandledRequest: "error" });
  server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
  server.events.on("response:mocked", ({ request, response }) => {
    if (new URL(request.url).pathname === "/api/member/auth/refresh") {
      refreshReplies.push({ status: response.status, cookie: response.headers.get("Set-Cookie") });
    }
  });
  ({ authSession: session } = await import("../src/common/auth/session"));
  ({ createAuthedClient } = await import("../src/common/auth/client"));
  // MSW owns this one setItem key for simulated cookies. All app writes still hit the spies.
  vi.stubGlobal("localStorage", new Proxy({}, { set: writeLocalStorage.mockReturnValue(true),
    get: (_, key) => key === "setItem"
      ? (name: string, value: string) => {
        if (name === "__msw-cookie-store__") virtualCookies.set(name, value);
        else writeLocalStorage(name, value);
      }
      : undefined }));
  vi.stubGlobal("sessionStorage", new Proxy({}, { set: writeSessionStorage.mockReturnValue(true),
    get: (_, key) => key === "setItem" ? writeSessionStorage : undefined }));
});

beforeEach(async () => {
  await resetMemberAuthMock(origin);
  paths.length = 0;
  refreshReplies.length = 0;
  writeLocalStorage.mockClear();
  writeSessionStorage.mockClear();
});

afterEach(() => {
  session?.clear();
  for (const channel of tabChannels.splice(0)) channel.close();
  vi.stubGlobal("navigator", originalNavigator);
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
  return { ...data, refreshCookie: response.headers.get("Set-Cookie")?.split(";", 1)[0] ?? "" };
}

it("restoreUsesRefreshCookie", async () => {
  const initial = await logIn();
  session.clear();
  expect(session.getAccessToken()).toBeNull();
  expect(await session.restore()).toEqual({ status: "signed-in", member: initial.member });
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

  const realFetch = globalThis.fetch;
  const browserFetch = vi.spyOn(globalThis, "fetch").mockImplementation(function (
    this: unknown,
    ...args: Parameters<typeof fetch>
  ) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return realFetch(...args);
  });
  const { data, response } = await createAuthedClient().GET("/member/me");
  expect(response.status).toBe(200);
  expect(data).toEqual(initial.member);
  expect(browserFetch).toHaveBeenCalledTimes(2);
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

it("does not replay a request for the previous member after a direct account change", async () => {
  const initial = await logIn();
  const next = await (await fetch(`${origin}/api/member/auth/trial`, { method: "POST" })).json();
  const members: (string | null)[] = [];
  server.use(http.get("*/api/member/me", ({ request }) => {
    const token = request.headers.get("Authorization");
    members.push(token);
    if (token !== "Bearer " + initial.accessToken) return HttpResponse.json(next.member);
    session.setSession(next);
    return HttpResponse.json({ code: "INVALID_TOKEN" }, { status: 401 });
  }));
  const { response } = await createAuthedClient().GET("/member/me");
  expect(response.status).toBe(401);
  expect(members).toEqual(["Bearer " + initial.accessToken]);
});

it("does not retry an anonymous request using the newly signed-in member's token", async () => {
  const next = await (await fetch(`${origin}/api/member/auth/trial`, { method: "POST" })).json();
  server.use(http.get("*/api/member/me", ({ request }) => {
    if (request.headers.has("Authorization")) return HttpResponse.json(next.member);
    session.setSession(next);
    return HttpResponse.json({ code: "INVALID_TOKEN" }, { status: 401 });
  }));

  const { response } = await createAuthedClient().GET("/member/me");
  expect(response.status).toBe(401);
  expect(paths).toEqual(["/api/member/auth/trial", "/api/member/me"]);
});

it("logOutClearsSession", async () => {
  await logIn();
  await session.logOut();
  expect(session.getAccessToken()).toBeNull();
  expect(await session.restore()).toEqual({ status: "signed-out" });
});

it("neverWritesWebStorage", async () => {
  await logIn();
  session.clear();
  expect(await session.restore()).toMatchObject({ status: "signed-in", member: { email: "demo@tourist.dev" } });
  expect((await createAuthedClient().GET("/member/me")).response.status).toBe(200);
  await session.logOut();
  expect(await session.restore()).toEqual({ status: "signed-out" });
  expect(writeLocalStorage).not.toHaveBeenCalled();
  expect(writeSessionStorage).not.toHaveBeenCalled();
});

it.each([
  ["network failure", HttpResponse.error()],
  ["HTTP 503", new HttpResponse(null, { status: 503 })],
])("restoreDistinguishesUnreachableServer (%s)", async (_reason, failure) => {
  const initial = await logIn();
  session.clear();
  server.use(http.post("*/api/member/auth/refresh", () => failure, { once: true }));

  const restore = session.restore();
  expect(session.isRestoring()).toBe(true);
  expect(await restore).toEqual({ status: "unreachable" });
  expect(session.isRestoring()).toBe(false);
  expect(session.getRestoreStatus()).toBe("unreachable");
  expect(session.getAccessToken()).toBeNull();
  expect(await session.restore()).toEqual({ status: "signed-in", member: initial.member });
});

it("mswCookieStorePersistsRefreshCookieShape", async () => {
  const { refreshCookie } = await logIn();
  const serialized = virtualCookies.get("__msw-cookie-store__");
  expect(serialized).toEqual(expect.any(String));
  expect(JSON.parse(serialized ?? "null")).toEqual(expect.arrayContaining([
    expect.objectContaining({
      key: "tourist_rt",
      value: refreshCookie.slice("tourist_rt=".length),
      domain: "localhost",
      path: "/api/member/auth",
      maxAge: 1_209_600,
    }),
  ]));
});

async function openTabs() {
  vi.stubGlobal("window", {});
  vi.stubGlobal("BroadcastChannel", class extends NodeBroadcastChannel {
    constructor(name: string) {
      super(name);
      tabChannels.push(this);
    }
  });
  try {
    vi.resetModules();
    const first = (await import("../src/common/auth/session")).authSession;
    vi.resetModules();
    const second = (await import("../src/common/auth/session")).authSession;
    return [first, second] as const;
  } finally {
    // MSW handles network requests in Node while both independently imported tabs keep their channels.
    vi.stubGlobal("window", undefined);
  }
}

async function refreshWithCurrentCookie(previous: string) {
  const response = await fetch(`${origin}/api/member/auth/refresh`, { method: "POST" });
  expect(response.status).toBe(200);
  expect(response.headers.get("Set-Cookie")).toMatch(/^tourist_rt=/);
  expect(response.headers.get("Set-Cookie")).not.toContain(previous);
}

it("serializesTabRefreshesAndBroadcastsLogout", async () => {
  const initial = await logIn();
  let queue = Promise.resolve();
  const lock = vi.fn((name: string, operation: () => Promise<unknown>) => {
    expect(name).toBe("tourist-auth");
    const next = queue.then(operation);
    queue = next.then(() => {}, () => {});
    return next;
  });
  vi.stubGlobal("navigator", { locks: { request: lock } });
  const [first, second] = await openTabs();
  expect(first).not.toBe(second);
  const results = await Promise.all([first.refresh(), second.refresh()]);
  for (const result of results) expect(result?.member).toEqual(initial.member);
  expect(lock).toHaveBeenCalledTimes(2);
  expect(refreshReplies[0]).toMatchObject({ status: 200, cookie: expect.stringMatching(/^tourist_rt=/) });
  await refreshWithCurrentCookie(initial.refreshCookie);

  expect(second.getAccessToken()).not.toBeNull();
  await first.logOut();
  await vi.waitFor(() => expect(second.getAccessToken()).toBeNull());
  expect(await second.restore()).toEqual({ status: "signed-out" });
});

it("concurrentTabRefreshesUseGraceWithoutLocks", async () => {
  const initial = await logIn();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("fetch", (request: Request) => {
    const headers = new Headers(request.headers);
    // Both tabs submitted the cookie before either rotation reached the browser.
    headers.set("Cookie", initial.refreshCookie);
    return realFetch(new Request(request, { headers }));
  });
  const [first, second] = await openTabs();
  vi.stubGlobal("fetch", realFetch);
  const results = await Promise.all([first.refresh(), second.refresh()]);

  for (const result of results) expect(result?.member).toEqual(initial.member);
  expect(refreshReplies).toEqual(expect.arrayContaining([
    { status: 200, cookie: expect.stringMatching(/^tourist_rt=/) },
    { status: 200, cookie: null },
  ]));
  expect(refreshReplies).toHaveLength(2);
  await refreshWithCurrentCookie(initial.refreshCookie);
});
