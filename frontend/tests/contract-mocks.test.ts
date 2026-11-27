import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv from "ajv";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, it } from "vitest";

import { systemHandlers } from "../src/mocks/handlers/system";

const contract = await SwaggerParser.dereference(
  fileURLToPath(new URL("../../contracts/system.yaml", import.meta.url)),
);
const response = contract.paths?.["/system/ping"]?.get?.responses?.["200"];
const schema = response && "content" in response
  ? response.content?.["application/json"]?.schema
  : undefined;
if (!schema) {
  throw new Error("Missing schema for GET /system/ping 200 application/json");
}

const validate = new Ajv().compile(schema);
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
