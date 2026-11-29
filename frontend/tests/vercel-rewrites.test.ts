import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { apiUrl } from "../src/common/api";

it("rewrites API, holiday, admin and service requests in order", () => {
  const config: unknown = JSON.parse(
    readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
  );

  expect(config).toHaveProperty("rewrites", [
    { source: "/api/project/:path*", destination: "https://TOURIST_PROJECT_API_HOST/project/:path*" },
    { source: "/api/:path*", destination: "https://TOURIST_API_HOST/:path*" },
    { source: "/holiday/:path*", destination: "/holiday.html" },
    { source: "/admin/:path*", destination: "/admin.html" },
    { source: "/:path*", destination: "/index.html" },
  ]);
});

describe("apiUrl", () => {
  it("prefixes an absolute API path", () => {
    expect(apiUrl("/lodging/search")).toBe("/api/lodging/search");
  });

  it("rejects a path without a leading slash", () => {
    expect(() => apiUrl("lodging")).toThrow(Error);
  });
});
