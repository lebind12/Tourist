import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { promisify } from "node:util";
import type { Manifest } from "vite";
import { expect, it } from "vitest";

it("leaves at least 2 KB beneath the holiday initial JavaScript budget", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "tourist-holiday-budget-"));
  try {
    const root = resolve(import.meta.dirname, "../..");
    await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--mode", "production", "--manifest", "--outDir", outDir, "--logLevel", "error"], {
      cwd: root, env: { ...process.env, NODE_ENV: "production" },
    });
    const manifest: Manifest = JSON.parse(await readFile(join(outDir, ".vite/manifest.json"), "utf8"));
    const initial = new Set<string>();
    function visit(key: string) {
      if (initial.has(key)) return;
      const chunk = manifest[key];
      if (!chunk) throw new Error(`Missing build chunk: ${key}`);
      initial.add(key);
      chunk.imports?.forEach(visit);
    }
    visit("holiday.html");
    const files = [...new Set([...initial].map((key) => manifest[key].file).filter((file) => file.endsWith(".js")))];
    const sizes = await Promise.all(files.map(async (file) => gzipSync(await readFile(join(outDir, file))).length));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    console.info(`Holiday initial JavaScript: ${total} bytes gzip across ${files.length} chunks`);
    expect(total).toBeLessThanOrEqual(78_000);

    const deferred = new Set(manifest["holiday.html"].dynamicImports);
    for (const key of deferred) manifest[key].dynamicImports?.forEach((child) => deferred.add(child));
    for (const module of ["EntryLogin", "QueueScreen"]) {
      const key = [...deferred].find((candidate) => manifest[candidate].name === module);
      expect(key && manifest[key].isDynamicEntry, `${module} must have a reachable lazy chunk`).toBe(true);
      expect(key && initial.has(key), `${module} must stay out of the initial JavaScript`).toBe(false);
    }
    for (const module of ["DemoPanel", "Booking", "SeatSelection"]) {
      expect(Object.values(manifest).some((chunk) => chunk.name === module)).toBe(false);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}, 30_000);
