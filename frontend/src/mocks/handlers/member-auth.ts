import { http, HttpResponse } from "msw";

import type { components } from "../../api/schema";

type MemberProfile = components["schemas"]["MemberProfile"];
type MemberAuthSession = components["schemas"]["MemberAuthSession"];
type MemberProblem = components["schemas"]["MemberProblem"];
type MemberLogInRequest = components["schemas"]["MemberLogInRequest"];
type MemberSignUpRequest = components["schemas"]["MemberSignUpRequest"];

type RefreshSession = {
  member: MemberProfile;
  startedAt: number;
  expiresAt: number;
  revoked: boolean;
};

const authPath = "*/api/member/auth";
const refreshCookieName = "tourist_rt";
const accessLifetime = 900;
const day = 86_400_000;

const demoEmail = "demo@tourist.dev";
const demoAccount = {
  member: {
    id: "e7d1e2a5-bc83-4558-848e-d4aa256bb266",
    email: demoEmail,
    displayName: "시연 회원",
    kind: "regular",
  } satisfies MemberProfile,
  password: "tourist-demo",
};
const accounts = new Map<string, { member: MemberProfile; password: string }>([[demoEmail, demoAccount]]);
const accessTokens = new Map<string, { member: MemberProfile; expiresAt: number }>();
const refreshTokens = new Map<string, { session: RefreshSession; usedAt: number | null }>();

export async function resetMemberAuthMock(origin = "https://localhost") {
  accounts.clear();
  accounts.set(demoEmail, demoAccount);
  accessTokens.clear();
  refreshTokens.clear();
  // Expire the cookie through MSW's public response handling for this origin.
  const response = await fetch(new URL("/api/member/auth/logout", origin), { method: "POST" });
  if (response.status !== 204) throw new Error("Could not clear the mock refresh cookie");
}

const jwks = {
  keys: [{
    kty: "EC",
    crv: "P-256",
    kid: "tourist-mock",
    use: "sig",
    alg: "ES256",
    x: "K3o4NBhzyEnojeUcBlEcyeii6asSCBnxkZ5saB75o_w",
    y: "0yvbeUTs_pWi8kr3FUV3xqBnRF4F3U3Jkh9q5gmpFfQ",
  }],
} satisfies components["schemas"]["MemberJwks"];

const problems = {
  VALIDATION_FAILED: { status: 400, title: "Bad Request" },
  EMAIL_TAKEN: { status: 409, title: "Conflict" },
  INVALID_CREDENTIALS: { status: 401, title: "Unauthorized" },
  INVALID_REFRESH: { status: 401, title: "Unauthorized" },
  REFRESH_REUSED: { status: 401, title: "Unauthorized" },
  INVALID_TOKEN: { status: 401, title: "Unauthorized" },
} satisfies Record<MemberProblem["code"], Pick<MemberProblem, "status" | "title">>;

function problem(code: MemberProblem["code"], headers = new Headers()) {
  const body: MemberProblem = { ...problems[code], type: "about:blank", code };
  headers.set("Content-Type", "application/problem+json");
  return HttpResponse.json(body, { status: body.status, headers });
}

async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (typeof body === "object" && body !== null && !Array.isArray(body)) {
      return { ...body };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return null;
}

function credentials(body: Record<string, unknown> | null): MemberLogInRequest | null {
  if (typeof body?.email !== "string" || typeof body.password !== "string") return null;
  return { email: body.email.trim().toLowerCase(), password: body.password };
}

function signupFields(body: Record<string, unknown> | null): MemberSignUpRequest | null {
  const login = credentials(body);
  if (!body || !login || typeof body.displayName !== "string"
    || Object.keys(body).length !== 3 || [...login.email].length > 254
    || !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i.test(login.email)) {
    return null;
  }
  const displayName = body.displayName.trim();
  const passwordLength = [...login.password].length;
  const nameLength = [...displayName].length;
  if (passwordLength < 8 || passwordLength > 64 || new TextEncoder().encode(login.password).length > 72
    || nameLength < 1 || nameLength > 20) {
    return null;
  }
  return { ...login, displayName };
}

function cookie(value: string, maxAge: number) {
  return `${refreshCookieName}=${value}; Path=/api/member/auth; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

function refreshProblem(code: "INVALID_REFRESH" | "REFRESH_REUSED") {
  return problem(code, new Headers({ "Set-Cookie": cookie("", 0) }));
}

function accessSession(member: MemberProfile, now: number): MemberAuthSession {
  const accessToken = crypto.randomUUID();
  accessTokens.set(accessToken, { member, expiresAt: now + accessLifetime * 1_000 });
  return { accessToken, tokenType: "Bearer", expiresIn: accessLifetime, member };
}

function rotateRefresh(session: RefreshSession, now: number, status: 200 | 201) {
  session.expiresAt = Math.min(now + 14 * day, session.startedAt + 30 * day);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  refreshTokens.set(token, { session, usedAt: null });
  const maxAge = Math.floor((session.expiresAt - now) / 1_000);
  return HttpResponse.json(accessSession(session.member, now), {
    status,
    headers: { "Set-Cookie": cookie(token, maxAge) },
  });
}

function startSession(member: MemberProfile, status: 200 | 201) {
  const now = Date.now();
  return rotateRefresh({ member, startedAt: now, expiresAt: now, revoked: false }, now, status);
}

export const memberAuthHandlers = [
  http.post(`${authPath}/signup`, async ({ request }) => {
    const fields = signupFields(await readObject(request));
    if (!fields) return problem("VALIDATION_FAILED");
    const { email, password, displayName } = fields;
    if (accounts.has(email)) return problem("EMAIL_TAKEN");
    const member: MemberProfile = { id: crypto.randomUUID(), email, displayName, kind: "regular" };
    accounts.set(email, { member, password });
    return startSession(member, 201);
  }),

  http.post(`${authPath}/trial`, () => {
    const member: MemberProfile = {
      id: crypto.randomUUID(),
      email: null,
      displayName: "체험 사용자 " + Math.floor(1000 + Math.random() * 9000),
      kind: "trial",
    };
    return startSession(member, 201);
  }),

  http.post(`${authPath}/login`, async ({ request }) => {
    const body = await readObject(request);
    const login = credentials(body);
    if (!body || !login || Object.keys(body).length !== 2 || [...login.password].length > 1024) {
      return problem("INVALID_CREDENTIALS");
    }
    const account = accounts.get(login.email);
    if (!account || account.password !== login.password) return problem("INVALID_CREDENTIALS");
    return startSession(account.member, 200);
  }),

  http.post(`${authPath}/refresh`, ({ cookies }) => {
    const token = refreshTokens.get(cookies[refreshCookieName]);
    const now = Date.now();
    if (!token || token.session.revoked || now >= token.session.expiresAt) {
      return refreshProblem("INVALID_REFRESH");
    }
    if (token.usedAt === null) {
      token.usedAt = now;
      return rotateRefresh(token.session, now, 200);
    }
    if (now - token.usedAt <= 10_000) {
      return HttpResponse.json(accessSession(token.session.member, now));
    }
    token.session.revoked = true;
    return refreshProblem("REFRESH_REUSED");
  }),

  http.post(`${authPath}/logout`, ({ cookies }) => {
    const token = refreshTokens.get(cookies[refreshCookieName]);
    if (token) token.session.revoked = true;
    return new HttpResponse(null, { status: 204, headers: { "Set-Cookie": cookie("", 0) } });
  }),

  http.get("*/api/member/me", ({ request }) => {
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "");
    const token = bearer && accessTokens.get(bearer[1]);
    if (!token || Date.now() >= token.expiresAt) {
      return problem("INVALID_TOKEN", new Headers({ "WWW-Authenticate": 'Bearer error="invalid_token"' }));
    }
    return HttpResponse.json(token.member);
  }),

  http.get("*/api/member/.well-known/jwks.json", () => HttpResponse.json(jwks)),
];
