import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import type { Plugin } from "vite";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidPattern = new RegExp(`^${uuid}$`, "i");
const stopRoute = new RegExp(`^/admin/traffic/runs/${uuid}$`, "i");
class JwksUnavailable extends Error {}

export function localTraffic(bookingTarget: string, queueTarget: string): Plugin {
  const booking = localOrigin(bookingTarget);
  const queue = localOrigin(queueTarget);
  const crowd = localOrigin(process.env.TOURIST_LOCAL_CROWD_URL ?? "");
  const tokens = { DEMO: process.env.CROWD_PUBLIC_TOKEN, OWNER: process.env.CROWD_ADMIN_TOKEN };
  const monitorToken = process.env.TOURIST_QUEUE_LOCAL_ADMIN_TOKEN;
  const credentials = [tokens.DEMO, tokens.OWNER, monitorToken];
  if (credentials.some((token) => !token || /[^\x21-\x7e]/.test(token)) || new Set(credentials).size !== credentials.length) {
    throw new Error("Set distinct server-side crowd and queue monitor credentials");
  }
  const jwks = createRemoteJWKSet(new URL("/member/.well-known/jwks.json", booking), {
    timeoutDuration: 3000, cacheMaxAge: 600_000, cooldownDuration: 30_000,
  });

  async function roleOf(incoming: IncomingMessage) {
    const authorization = incoming.headersDistinct.authorization;
    const token = authorization?.length === 1 ? /^Bearer ([^,\s]+)$/i.exec(authorization[0])?.[1] : undefined;
    if (!token || token.length > 8192) return;
    try {
      const { payload } = await jwtVerify(token, async (header, signature) => {
        if (typeof header.kid !== "string" || !header.kid) throw new errors.JWSInvalid("Missing key ID");
        try {
          return await jwks(header, signature);
        } catch (failure) {
          if (failure instanceof errors.JWKSNoMatchingKey) throw failure;
          throw new JwksUnavailable();
        }
      }, {
        algorithms: ["ES256"],
        issuer: "tourist-member",
        audience: "support-admin",
        requiredClaims: ["exp", "iat", "sub", "jti"],
      });
      const { role, sub, jti, iat, exp } = payload;
      if ((role === "DEMO" || role === "OWNER")
        && sub && uuidPattern.test(sub) && jti && uuidPattern.test(jti)
        && typeof iat === "number" && Number.isInteger(iat) && iat <= Date.now() / 1000 + 30
        && typeof exp === "number" && Number.isInteger(exp) && exp > iat && exp - iat <= 900) return role;
    } catch (failure) {
      if (failure instanceof JwksUnavailable) return "unavailable";
    }
  }

  async function forward(incoming: IncomingMessage, response: ServerResponse, path: string, monitor: boolean) {
    const role = await roleOf(incoming);
    if (response.destroyed) return;
    if (role === "unavailable") {
      problem(response, 503, "UPSTREAM_UNAVAILABLE", "Service Unavailable");
      return;
    }
    if (!role) {
      response.setHeader("WWW-Authenticate", "Bearer");
      problem(response, 401, "ADMIN_AUTH_REQUIRED", "Unauthorized");
      return;
    }
    const credential = monitor ? monitorToken : tokens[role];
    const upstream = request(monitor ? queue : crowd, {
      path,
      method: incoming.method,
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${credential}`,
        ...(incoming.headers["content-type"] && { "Content-Type": incoming.headers["content-type"] }),
      },
    }, (result) => {
      if (response.destroyed) return;
      response.writeHead(result.statusCode ?? 502, {
        "Cache-Control": "no-store",
        "Content-Type": result.headers["content-type"] ?? "application/json",
      });
      result.on("error", () => response.destroy());
      result.pipe(response);
    });
    upstream.on("error", () => {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else problem(response, 502, "UPSTREAM_UNAVAILABLE", "Bad Gateway");
    });
    incoming.on("error", () => upstream.destroy());
    response.on("close", () => upstream.destroy());
    incoming.pipe(upstream);
  }

  return {
    name: "tourist-local-traffic",
    configureServer(server) {
      if (!["127.0.0.1", "::1"].some((host) => host === server.config.server.host)) {
        throw new Error("Local traffic requires Vite to listen on 127.0.0.1 or ::1");
      }
      server.middlewares.use((incoming, response, next) => {
        const url = incoming.url ?? "";
        if (!url.startsWith("/api/")) return next();
        const upstreamPath = url.slice("/api".length);
        const path = upstreamPath.split("?", 1)[0];
        const monitor = path === "/admin/queue";
        if (monitor || path.startsWith("/admin/queue/") || path === "/admin/traffic" || path.startsWith("/admin/traffic/")) {
          const method = incoming.method;
          const reading = method === "GET" && (monitor || path === "/admin/traffic/runs/current");
          const starting = method === "POST" && path === "/admin/traffic/runs";
          const stopping = method === "DELETE" && stopRoute.test(path);
          if (reading || starting || stopping) void forward(incoming, response, monitor ? upstreamPath : path, monitor);
          else problem(response, 404, "NOT_FOUND", "Not Found");
          return;
        }
        next();
      });
    },
  };
}

function localOrigin(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname)
    || !url.port || url.href !== `${url.origin}/`) {
    throw new Error("Local traffic upstreams require an explicit HTTP loopback port");
  }
  return url;
}

function problem(response: ServerResponse, status: number, code: string, title: string) {
  response.writeHead(status, { "Content-Type": "application/problem+json", "Cache-Control": "no-store" });
  response.end(JSON.stringify({ type: "about:blank", title, status, code }));
}
