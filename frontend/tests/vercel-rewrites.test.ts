import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { apiUrl } from "../src/common/api";

function readVercelConfig(host: string): unknown {
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "const { config } = await import(process.argv[1]); process.stdout.write(JSON.stringify(config));",
      new URL("../vercel.mjs", import.meta.url).href,
    ],
    { encoding: "utf8", env: { ...process.env, TOURIST_API_HOST: host }, stdio: "pipe" },
  );
  return JSON.parse(output);
}

it("rewrites API, holiday, admin and service requests in order", () => {
  const config = readVercelConfig("tourist-api.example.test");

  expect(config).toHaveProperty("rewrites", [
    { source: "/api/:path*", destination: "https://tourist-api.example.test/:path*" },
    { source: "/holiday/:path*", destination: "/holiday.html" },
    { source: "/admin/:path*", destination: "/admin.html" },
    { source: "/:path*", destination: "/index.html" },
  ]);
});

it("adds noindex to every response", () => {
  expect(readVercelConfig("preview-api.example.test")).toHaveProperty("headers", [
    { source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
  ]);
});

it.each(["", "https://api.example.test/a/path"])("rejects an invalid API host %j", (host) => {
  expect(() => readVercelConfig(host)).toThrow(/TOURIST_API_HOST/);
});

describe("apiUrl", () => {
  it("prefixes an absolute API path", () => {
    expect(apiUrl("/lodging/search")).toBe("/api/lodging/search");
  });

  it("rejects a path without a leading slash", () => {
    expect(() => apiUrl("lodging")).toThrow(Error);
  });
});
