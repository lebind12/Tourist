import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv from "ajv";

export async function responseValidator(
  contractFile: string,
  path: string,
  method: string,
  status: string,
  mediaType = "application/json",
) {
  const contract = await SwaggerParser.dereference(contractFile);
  const operations: Record<string, unknown> = contract.paths?.[path] ?? {};
  const operation = operations[method.toLowerCase()];
  const response = isObject(operation) && isObject(operation.responses)
    ? operation.responses[status]
    : undefined;
  const media = isObject(response) && isObject(response.content)
    ? response.content[mediaType]
    : undefined;
  const schema = isObject(media) ? media.schema : undefined;
  if (!isObject(schema)) {
    throw new Error(`Missing schema for ${method.toUpperCase()} ${path} ${status} ${mediaType} in ${contractFile}`);
  }

  closeObjects(schema, new WeakSet());
  return new Ajv()
    .addKeyword("example")
    .addFormat("date", { validate: (value: string) => {
      const parsed = new Date(value);
      return /^\d{4}-\d{2}-\d{2}$/.test(value)
        && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    } })
    .addFormat("date-time", { validate: (value: string) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
        && Number.isFinite(Date.parse(value)) })
    .addFormat("uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    .compile(schema);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function closeObjects(schema: unknown, seen: WeakSet<object>): void {
  if (!isObject(schema) || seen.has(schema)) return;
  seen.add(schema);

  if ((schema.type === "object" || "properties" in schema) && !("additionalProperties" in schema)) {
    schema.additionalProperties = false;
  }

  for (const keyword of ["properties", "patternProperties", "definitions", "$defs"]) {
    const children = schema[keyword];
    if (isObject(children)) {
      for (const child of Object.values(children)) closeObjects(child, seen);
    }
  }
  for (const keyword of ["items", "additionalProperties", "not", "oneOf", "anyOf", "allOf"]) {
    const children = schema[keyword];
    if (Array.isArray(children)) {
      for (const child of children) closeObjects(child, seen);
    } else {
      closeObjects(children, seen);
    }
  }
}
