import { errors, importJWK } from "jose";

export class JwksUnavailable extends Error {}

type Keys = Map<string, Awaited<ReturnType<typeof importJWK>>>;

export function adminJwks(url: URL) {
  let keys: Keys = new Map();
  let expiresAt = 0;
  let unknownAfter = 0;
  let retryAt = 0;
  let refresh: Promise<void> | undefined;

  return async function keyFor(kid: string): Promise<Awaited<ReturnType<typeof importJWK>>> {
    const now = Date.now();
    const fresh = now < expiresAt;
    const cached = fresh ? keys.get(kid) : undefined;
    if (cached) return cached;
    if (refresh) {
      await refresh;
      return keyFor(kid);
    }
    if (now < retryAt) throw new JwksUnavailable();
    if (fresh && now < unknownAfter) throw new errors.JWKSNoMatchingKey();

    refresh = fetchKeys(url).then((updated) => {
      const finished = Date.now();
      keys = updated;
      expiresAt = finished + 600_000;
      unknownAfter = fresh || !keys.has(kid) ? finished + 30_000 : 0;
      retryAt = 0;
    }, () => {
      retryAt = Date.now() + 5000;
      throw new JwksUnavailable();
    }).finally(() => { refresh = undefined; });
    await refresh;

    const key = keys.get(kid);
    if (!key) throw new errors.JWKSNoMatchingKey();
    return key;
  };
}

async function fetchKeys(url: URL): Promise<Keys> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new JwksUnavailable();
  }

  const reader = response.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 65_536) throw new JwksUnavailable();
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }

  const payload: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!payload || typeof payload !== "object" || !("keys" in payload) || !Array.isArray(payload.keys)) {
    throw new JwksUnavailable();
  }
  const keys: Keys = new Map();
  const rows: unknown[] = payload.keys;
  for (const row of rows) {
    if (!row || typeof row !== "object" || !("kty" in row) || row.kty !== "EC"
      || !("crv" in row) || row.crv !== "P-256" || ("alg" in row && row.alg != null && row.alg !== "ES256")
      || ("use" in row && row.use != null && row.use !== "sig") || "d" in row) continue;
    if (!("kid" in row) || typeof row.kid !== "string" || !row.kid.trim() || keys.has(row.kid)
      || !("x" in row) || typeof row.x !== "string" || !("y" in row) || typeof row.y !== "string") {
      throw new JwksUnavailable();
    }
    keys.set(row.kid, await importJWK({ kty: "EC", crv: "P-256", x: row.x, y: row.y }, "ES256"));
  }
  if (keys.size === 0) throw new JwksUnavailable();
  return keys;
}
