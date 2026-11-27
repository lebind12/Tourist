import { fileURLToPath } from "node:url";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, it } from "vitest";

import { systemHandlers } from "../src/mocks/handlers/system";
import { responseValidator } from "./contract";

const validate = await responseValidator(
  fileURLToPath(new URL("../../contracts/system.yaml", import.meta.url)),
  "/system/ping", "get", "200",
);
const server = setupServer(...systemHandlers);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

it("validates the MSW response against the contract", async () => {
  const response = await fetch("http://localhost/api/system/ping");
  expect(response.status).toBe(200);
  expect(validate(await response.json()), JSON.stringify(validate.errors)).toBe(true);
});

it("statusAsNumberIsRejected", () => {
  expect(validate({ status: 1, service: "booking" })).toBe(false);
  expect(validate.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ instancePath: "/status" }),
  ]));
});

it("rejects fields outside the contract", () => {
  expect(validate({ status: "ok", service: "booking", secret: "x" })).toBe(false);
  expect(validate.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ keyword: "additionalProperties" }),
  ]));
});

it("rejects a missing required field", () => {
  expect(validate({ status: "ok" })).toBe(false);
  expect(validate.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ keyword: "required", params: { missingProperty: "service" } }),
  ]));
});
