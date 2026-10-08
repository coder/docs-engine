import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listTarball } from "./contents.mjs";
import { buildPackagesWithoutMaps, packPackage } from "./pack.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test(
  "packs a package with release URLs, the version, and no maps",
  { timeout: 600_000 },
  async () => {
    await buildPackagesWithoutMaps(repoRoot);
    const outDir = mkdtempSync(path.join(tmpdir(), "pack-"));
    const file = await packPackage({
      repoRoot,
      pkg: "docs-ui",
      version: "0.1.0",
      license: { spdx: "Apache-2.0", text: "Apache License\n" },
      outDir,
    });
    assert.equal(path.basename(file), "coder-docs-ui-0.1.0.tgz");
    const entries = await listTarball(file);
    assert.ok(entries.includes("package/LICENSE"));
    assert.ok(!entries.some((e) => e.endsWith(".map")));
    const manifest = JSON.parse(
      execFileSync("tar", ["-xzOf", file, "package/package.json"], { encoding: "utf8" }),
    );
    assert.equal(manifest.version, "0.1.0");
    assert.equal(manifest.license, "Apache-2.0");
    assert.equal(
      manifest.dependencies["@coder/docs-config"],
      "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-config-0.1.0.tgz",
    );
    assert.ok(!JSON.stringify(manifest).includes("catalog:"));
    assert.ok(!JSON.stringify(manifest).includes("workspace:"));
  },
);
