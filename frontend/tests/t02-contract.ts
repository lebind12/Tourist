import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import { expect } from "vitest";
import { responseValidator } from "./contract";

export const origin = "https://localhost";
const exercised = new Set<string>();
const key = (domain: string, path: string, method: string, status: string | number) => [domain, path, method, status].join(" ");
const contractFile = (domain: string) => fileURLToPath(new URL("../../contracts/" + domain + ".yaml", import.meta.url));

export async function call<T>(
  domain: string, path: string, method = "get", status = 200,
  options: { url?: string; token?: string; body?: unknown; code?: string; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", "Bearer " + options.token);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(origin + "/api" + (options.url ?? path), {
    method, headers, body: JSON.stringify(options.body),
  });
  const content = await response.text();
  expect(response.status, content).toBe(status);
  if (status === 204) {
    expect(content).toBe("");
    exercised.add(key(domain, path, method, status));
    return undefined as T;
  }
  const media = status >= 400 ? "application/problem+json" : "application/json";
  expect(response.headers.get("Content-Type")?.split(";")[0]).toBe(media);
  const contract = contractFile(domain);
  const validate = await responseValidator(contract, path, method, String(status), media);
  const body: unknown = JSON.parse(content);
  expect(validate(body), JSON.stringify(validate.errors)).toBe(true);
  if (options.code) expect(body).toMatchObject({ status, code: options.code });
  exercised.add(key(domain, path, method, status));
  return body as T;
}

export async function expectContractCoverage(domains: string[], backendOnly: string[] = []) {
  const missing = [];
  for (const domain of domains) {
    const document = await SwaggerParser.dereference(contractFile(domain));
    for (const [path, operations] of Object.entries(document.paths ?? {})) {
      for (const [method, operation] of Object.entries(operations ?? {})) {
        if (!operation || typeof operation !== "object" || !("responses" in operation)
          || !operation.responses || typeof operation.responses !== "object") continue;
        for (const status of Object.keys(operation.responses)) {
          const response = key(domain, path, method, status);
          if (!exercised.has(response) && !backendOnly.includes(response)) missing.push(response);
        }
      }
    }
  }
  expect(missing).toEqual([]);
}

export async function trial() {
  const response = await fetch(origin + "/api/member/auth/trial", { method: "POST" });
  expect(response.status).toBe(201);
  const { accessToken } = await response.json() as { accessToken: string };
  return accessToken;
}
