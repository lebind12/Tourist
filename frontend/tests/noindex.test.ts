import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each(["index", "holiday", "admin"])("sets noindex in the %s entry", (entry) => {
  const html = readFileSync(new URL(`../${entry}.html`, import.meta.url), "utf8");
  expect(html).toContain('<meta name="robots" content="noindex"');
});
