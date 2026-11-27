import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv from "ajv";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";
import { responseValidator } from "./contract";

const contract = fileURLToPath(new URL("../../contracts/member-auth.yaml", import.meta.url));
const auth = "/member/auth";
const server = setupServer(...memberAuthHandlers);
const demo = { email: "demo@tourist.dev", password: "tourist-demo" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => resetMemberAuthMock());
afterAll(() => server.close());

async function request(path: string, method: "get" | "post", options: Omit<RequestInit, "method"> = {}) {
  return fetch(`https://localhost/api${path}`, { ...options, method });
}

function postJson(path: string, body: object) {
  return request(path, "post", {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function expectBody(response: Response, path: string, method: string, status: number, code?: string) {
  const mediaType = code ? "application/problem+json" : "application/json";
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")?.split(";")[0]).toBe(mediaType);
  const validate = await responseValidator(contract, path, method, String(status), mediaType);
  const body: unknown = await response.json();
  expect(validate(body), JSON.stringify(validate.errors)).toBe(true);
  if (code) expect(body).toMatchObject({ status, code });
  return body;
}

function expectRefreshCookie(response: Response, maxAge = 1_209_600) {
  const [cookie, ...attributes] = (response.headers.get("Set-Cookie") ?? "").split("; ");
  expect(cookie).toMatch(maxAge === 0 ? /^tourist_rt=$/ : /^tourist_rt=[A-Za-z0-9_-]{43}$/);
  expect(attributes).toEqual(expect.arrayContaining([
    "HttpOnly", "Secure", "SameSite=Strict", "Path=/api/member/auth", `Max-Age=${maxAge}`,
  ]));
  return cookie;
}

it("logs in, reads the profile, refreshes and logs out the demo account", async () => {
  const login = await postJson(`${auth}/login`, demo);
  const loginCookie = expectRefreshCookie(login);
  const session = await expectBody(login, `${auth}/login`, "post", 200);
  expect(session).toMatchObject({ tokenType: "Bearer", expiresIn: 900 });
  if (typeof session !== "object" || session === null || !("accessToken" in session)) {
    throw new Error("The validated session is missing its access token");
  }

  const me = await request("/member/me", "get", {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  expect(await expectBody(me, "/member/me", "get", 200)).toMatchObject({ email: demo.email, kind: "regular" });

  const refresh = await request(`${auth}/refresh`, "post");
  const rotatedCookie = expectRefreshCookie(refresh);
  expect(rotatedCookie).not.toBe(loginCookie);
  expect(await expectBody(refresh, `${auth}/refresh`, "post", 200))
    .toMatchObject({ member: { email: demo.email } });

  const logout = await request(`${auth}/logout`, "post");
  expect(logout.status).toBe(204);
  expect(await logout.text()).toBe("");
  expectRefreshCookie(logout, 0);

  for (const headers of [undefined, { Cookie: rotatedCookie }]) {
    const invalidRefresh = await request(`${auth}/refresh`, "post", { headers });
    expectRefreshCookie(invalidRefresh, 0);
    await expectBody(invalidRefresh, `${auth}/refresh`, "post", 401, "INVALID_REFRESH");
  }
});

it("normalizes signup email and rejects a case-insensitive duplicate", async () => {
  const account = { email: "  new-member@example.com ", password: "test-password", displayName: "Traveler" };
  const signup = await postJson(`${auth}/signup`, account);
  expectRefreshCookie(signup);
  expect(await expectBody(signup, `${auth}/signup`, "post", 201)).toMatchObject({
    member: { email: "new-member@example.com", kind: "regular", displayName: "Traveler" },
  });

  const duplicate = await postJson(`${auth}/signup`, { ...account, email: "NEW-MEMBER@EXAMPLE.COM" });
  await expectBody(duplicate, `${auth}/signup`, "post", 409, "EMAIL_TAKEN");
});

it("rejects signup outside the password and display name limits", async () => {
  const signup = await postJson(`${auth}/signup`, {
    email: "invalid@example.com", password: "short", displayName: "",
  });
  await expectBody(signup, `${auth}/signup`, "post", 400, "VALIDATION_FAILED");
});

it("rejects an incorrect password", async () => {
  const login = await postJson(`${auth}/login`, { ...demo, password: "wrong-password" });
  await expectBody(login, `${auth}/login`, "post", 401, "INVALID_CREDENTIALS");
});

it.each([
  { email: "not-an-email" },
  { displayName: "    " },
  { displayName: "\tTraveler" },
  { displayName: "Traveler\u202E" },
  { password: "😀".repeat(19) },
  { unexpected: true },
])("rejects invalid signup fields (%j)", async (fields) => {
  const signup = await postJson(`${auth}/signup`, {
    email: "valid@example.com", password: "test-password", displayName: "Traveler", ...fields,
  });
  await expectBody(signup, `${auth}/signup`, "post", 400, "VALIDATION_FAILED");
});

it("trims displayName and validates Unicode code points", async () => {
  const name = "😀".repeat(20);
  const input = { email: `  unicode@example.com  `, password: "😀".repeat(18), displayName: `  ${name}  ` };
  const spec = await SwaggerParser.dereference(contract);
  if (!("components" in spec)) throw new Error("Missing OpenAPI components");
  const schema = spec.components?.schemas?.MemberSignUpRequest;
  if (!schema) throw new Error("Missing MemberSignUpRequest");
  const validate = new Ajv().addFormat("password", true).addFormat("email", /^\S+@\S+$/).compile(schema);
  expect(validate(input), JSON.stringify(validate.errors)).toBe(true);

  const signup = await postJson(`${auth}/signup`, input);
  expect(await expectBody(signup, `${auth}/signup`, "post", 201))
    .toMatchObject({ member: { displayName: name } });
});

it("starts a trial session for a member without an email", async () => {
  const trial = await request(`${auth}/trial`, "post");
  expectRefreshCookie(trial);
  expect(await expectBody(trial, `${auth}/trial`, "post", 201))
    .toMatchObject({ member: { email: null, kind: "trial", displayName: expect.stringMatching(/^체험 사용자 \d{4}$/) } });
});

it("issues only a new access token during refresh grace and revokes the session on later reuse", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const login = await postJson(`${auth}/login`, demo);
    const originalCookie = expectRefreshCookie(login);
    const rotated = await request(`${auth}/refresh`, "post", { headers: { Cookie: originalCookie } });
    const currentCookie = expectRefreshCookie(rotated);
    const rotatedSession = await expectBody(rotated, `${auth}/refresh`, "post", 200);

    clock.mockReturnValue(now + 10_000);
    const grace = await request(`${auth}/refresh`, "post", { headers: { Cookie: originalCookie } });
    expect(grace.headers.get("Set-Cookie")).toBeNull();
    expect(await expectBody(grace, `${auth}/refresh`, "post", 200)).not.toEqual(rotatedSession);

    clock.mockReturnValue(now + 10_001);
    const reused = await request(`${auth}/refresh`, "post", { headers: { Cookie: originalCookie } });
    expectRefreshCookie(reused, 0);
    await expectBody(reused, `${auth}/refresh`, "post", 401, "REFRESH_REUSED");

    const revoked = await request(`${auth}/refresh`, "post", { headers: { Cookie: currentCookie } });
    await expectBody(revoked, `${auth}/refresh`, "post", 401, "INVALID_REFRESH");
  } finally {
    clock.mockRestore();
  }
});

it("caps rotations at 30 days from login", async () => {
  const now = Date.now();
  const day = 86_400_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    let token = expectRefreshCookie(await postJson(`${auth}/login`, demo));
    for (const [days, maxAge] of [[13, 14], [26, 4]]) {
      clock.mockReturnValue(now + days * day);
      const refresh = await request(`${auth}/refresh`, "post", { headers: { Cookie: token } });
      expect(refresh.status).toBe(200);
      token = expectRefreshCookie(refresh, maxAge * 86_400);
    }
    clock.mockReturnValue(now + 30 * day);
    const expired = await request(`${auth}/refresh`, "post", { headers: { Cookie: token } });
    await expectBody(expired, `${auth}/refresh`, "post", 401, "INVALID_REFRESH");
    expectRefreshCookie(expired, 0);
  } finally {
    clock.mockRestore();
  }
});

it("clears the cookie even when logout receives an invalid token", async () => {
  const logout = await request(`${auth}/logout`, "post", { headers: { Cookie: "tourist_rt=unknown" } });
  expect(logout.status).toBe(204);
  expect(await logout.text()).toBe("");
  expectRefreshCookie(logout, 0);
});

it.each([undefined, "Bearer unknown"])("challenges a missing or unknown bearer token (%s)", async (authorization) => {
  const headers = authorization ? { Authorization: authorization } : undefined;
  const me = await request("/member/me", "get", { headers });
  expect(me.headers.get("WWW-Authenticate")).toBe('Bearer error="invalid_token"');
  await expectBody(me, "/member/me", "get", 401, "INVALID_TOKEN");
});

it("publishes a public ES256 key", async () => {
  const path = "/member/.well-known/jwks.json";
  const jwks = await request(path, "get");
  expect(await expectBody(jwks, path, "get", 200))
    .toMatchObject({ keys: [expect.objectContaining({ kty: "EC", crv: "P-256", alg: "ES256", use: "sig" })] });
});
