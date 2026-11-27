import { access, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { expect, it, vi } from "vitest";

it.each([undefined, "true"])("excludes MSW from production (VITE_USE_MOCK=%s)", async (flag) => {
  const outDir = await mkdtemp(join(tmpdir(), "tourist-production-"));
  vi.stubEnv("VITE_USE_MOCK", flag);

  try {
    await build({
      root: resolve(import.meta.dirname, ".."),
      mode: "production",
      logLevel: "silent",
      build: { outDir },
    });

    const assets = join(outDir, "assets");
    const scripts = (await readdir(assets)).filter((name) => name.endsWith(".js"));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const source = await readFile(join(assets, script), "utf8");
      expect(source.includes("msw"), script).toBe(false);
      expect(source.includes("mockServiceWorker"), script).toBe(false);
    }
    await expect(access(join(outDir, "mockServiceWorker.js"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    vi.unstubAllEnvs();
    await rm(outDir, { force: true, recursive: true });
  }
}, 20_000);
