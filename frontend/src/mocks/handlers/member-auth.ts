import { http, HttpResponse } from "msw";

import type { components } from "../../api/schema";
import { digest, passwordDigest, resetAuthState, withAuthState, type AuthState, type RefreshSession } from "./member-auth-state";

type MemberProfile = components["schemas"]["MemberProfile"];
type MemberAuthSession = components["schemas"]["MemberAuthSession"];
type MemberProblem = components["schemas"]["MemberProblem"];
type MemberLogInRequest = components["schemas"]["MemberLogInRequest"];
type MemberSignUpRequest = components["schemas"]["MemberSignUpRequest"];

const authPath = "*/api/member/auth";
const refreshCookiePath = "/api/member/auth";
const refreshCookieName = "tourist_rt";
const accessLifetime = 900;
const day = 86_400_000;

export async function resetMemberAuthMock(origin = "https://localhost") {
  await resetAuthState();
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
    || nameLength < 1 || nameLength > 20 || /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(body.displayName)) {
    return null;
  }
  return { ...login, displayName };
}

function cookie(value: string, maxAge: number) {
  return `${refreshCookieName}=${value}; Path=${refreshCookiePath}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

function refreshProblem(code: "INVALID_REFRESH" | "REFRESH_REUSED") {
  return problem(code, new Headers({ "Set-Cookie": cookie("", 0) }));
}

function requestRefreshToken(request: Request, cookies: Record<string, string>): string | undefined {
  if (typeof window === "undefined") return cookies[refreshCookieName];
  const url = new URL(request.url);
  if (url.origin !== location.origin || request.credentials === "omit") return;

  // MSW loads its virtual jar per tab. Read its latest shared cookie after another tab rotates it.
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem("__msw-cookie-store__") ?? "null");
  } catch {
    return;
  }
  if (!Array.isArray(stored)) return;
  for (const item of stored) {
    if (item?.key === refreshCookieName && item.domain === url.hostname && item.path === refreshCookiePath
      && item.maxAge !== 0 && typeof item.value === "string") {
      return item.value;
    }
  }
}

async function issueTokens() {
  const accessToken = crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const refreshToken = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const [accessDigest, refreshDigest] = await Promise.all([digest(accessToken), digest(refreshToken)]);
  return { accessToken, accessDigest, refreshToken, refreshDigest };
}

type IssuedTokens = Awaited<ReturnType<typeof issueTokens>>;

function accessSession(state: AuthState, tokens: IssuedTokens, member: MemberProfile, now: number): MemberAuthSession {
  state.accessTokens.set(tokens.accessDigest, { member, expiresAt: now + accessLifetime * 1_000 });
  return { accessToken: tokens.accessToken, tokenType: "Bearer", expiresIn: accessLifetime, member };
}

function rotateRefresh(state: AuthState, tokens: IssuedTokens, session: RefreshSession, now: number, status: 200 | 201) {
  session.expiresAt = Math.min(now + 14 * day, session.startedAt + 30 * day);
  state.refreshTokens.set(tokens.refreshDigest, { session, usedAt: null });
  const maxAge = Math.floor((session.expiresAt - now) / 1_000);
  return HttpResponse.json(accessSession(state, tokens, session.member, now), {
    status,
    headers: { "Set-Cookie": cookie(tokens.refreshToken, maxAge) },
  });
}

function startSession(state: AuthState, tokens: IssuedTokens, member: MemberProfile, status: 200 | 201) {
  const now = Date.now();
  return rotateRefresh(state, tokens, { member, startedAt: now, expiresAt: now, revoked: false }, now, status);
}

export const memberAuthHandlers = [
  http.post(`${authPath}/signup`, async ({ request }) => {
    const fields = signupFields(await readObject(request));
    if (!fields) return problem("VALIDATION_FAILED");
    const { email, password, displayName } = fields;
    const [passwordHash, tokens] = await Promise.all([passwordDigest(email, password), issueTokens()]);
    const member: MemberProfile = { id: crypto.randomUUID(), email, displayName, kind: "regular" };
    return withAuthState((state) => {
      if (state.accounts.has(email)) return problem("EMAIL_TAKEN");
      state.accounts.set(email, { member, passwordDigest: passwordHash });
      return startSession(state, tokens, member, 201);
    });
  }),

  http.post(`${authPath}/trial`, async () => {
    const member: MemberProfile = {
      id: crypto.randomUUID(),
      email: null,
      displayName: "체험 사용자 " + Math.floor(1000 + Math.random() * 9000),
      kind: "trial",
    };
    const tokens = await issueTokens();
    return withAuthState((state) => startSession(state, tokens, member, 201));
  }),

  http.post(`${authPath}/login`, async ({ request }) => {
    const body = await readObject(request);
    const login = credentials(body);
    if (!body || !login || Object.keys(body).length !== 2 || [...login.password].length > 1024) {
      return problem("INVALID_CREDENTIALS");
    }
    const [passwordHash, tokens] = await Promise.all([passwordDigest(login.email, login.password), issueTokens()]);
    return withAuthState((state) => {
      const account = state.accounts.get(login.email);
      if (!account || account.passwordDigest !== passwordHash) return problem("INVALID_CREDENTIALS");
      return startSession(state, tokens, account.member, 200);
    });
  }),

  http.post(`${authPath}/refresh`, async ({ request, cookies }) => {
    const raw = requestRefreshToken(request, cookies);
    if (!raw) return refreshProblem("INVALID_REFRESH");
    const [key, tokens] = await Promise.all([digest(raw), issueTokens()]);
    return withAuthState((state) => {
      const token = state.refreshTokens.get(key);
      const now = Date.now();
      if (!token || token.session.revoked || now >= token.session.expiresAt) {
        return refreshProblem("INVALID_REFRESH");
      }
      if (token.usedAt === null) {
        token.usedAt = now;
        return rotateRefresh(state, tokens, token.session, now, 200);
      }
      if (now - token.usedAt <= 10_000) {
        return HttpResponse.json(accessSession(state, tokens, token.session.member, now));
      }
      token.session.revoked = true;
      return refreshProblem("REFRESH_REUSED");
    });
  }),

  http.post(`${authPath}/logout`, async ({ request, cookies }) => {
    const raw = requestRefreshToken(request, cookies);
    if (raw) {
      const key = await digest(raw);
      await withAuthState((state) => {
        const token = state.refreshTokens.get(key);
        if (token) token.session.revoked = true;
      });
    }
    return new HttpResponse(null, { status: 204, headers: { "Set-Cookie": cookie("", 0) } });
  }),

  http.get("*/api/member/me", async ({ request }) => {
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "");
    const key = bearer && await digest(bearer[1]);
    const token = key && await withAuthState((state) => state.accessTokens.get(key));
    if (!token || Date.now() >= token.expiresAt) {
      return problem("INVALID_TOKEN", new Headers({ "WWW-Authenticate": 'Bearer error="invalid_token"' }));
    }
    return HttpResponse.json(token.member);
  }),

  http.get("*/api/member/.well-known/jwks.json", () => HttpResponse.json(jwks)),
];
