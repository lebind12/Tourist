import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";

it("builds the service, holiday and admin HTML entries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tourist-frontend-"));
  const outDir = join(directory, "dist");

  try {
    await build({
      root: resolve(import.meta.dirname, ".."),
      logLevel: "silent",
      build: { outDir },
    });

    const pages = (await readdir(outDir)).filter((file) => file.endsWith(".html"));
    expect(pages.sort()).toEqual(["admin.html", "holiday.html", "index.html"]);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}, 20_000);
