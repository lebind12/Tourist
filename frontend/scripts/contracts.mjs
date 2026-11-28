import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const directory = resolve(import.meta.dirname, "../../contracts");
const inputs = readdirSync(directory)
  .filter((file) => !file.startsWith(".") && file.endsWith(".yaml") && file !== "redocly.yaml")
  .sort()
  .map((file) => join(directory, file));

if (inputs.length === 0) {
  throw new Error("No OpenAPI contracts found");
}

const config = join(directory, "redocly.yaml");
const output = resolve(import.meta.dirname, "../src/api/schema.d.ts");

if (process.argv[2] === "lint") {
  execFileSync("redocly", ["lint", "--config", config, ...inputs], { stdio: "inherit" });
} else if (inputs.length === 1) {
  execFileSync("openapi-typescript", [inputs[0], "-o", output], { stdio: "inherit" });
} else {
  const temporary = mkdtempSync(join(tmpdir(), "tourist-contracts-"));
  const combined = join(temporary, "openapi.yaml");
  try {
    execFileSync("redocly", ["join", ...inputs, "--output", combined], { stdio: "inherit" });
    execFileSync("openapi-typescript", [combined, "-o", output], { stdio: "inherit" });
  } finally {
    rmSync(temporary, { force: true, recursive: true });
  }
}
