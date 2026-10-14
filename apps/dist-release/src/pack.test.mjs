import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listTarball, readTarballEntry } from "./contents.mjs";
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
    assert.equal(await readTarballEntry(file, "package/LICENSE"), "Apache License\n");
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

const apache = { spdx: "Apache-2.0", text: "Apache License\n" };

function fakeRepo(files) {
  const root = mkdtempSync(path.join(tmpdir(), "fake-repo-"));
  const pkgDir = path.join(root, "packages", "docs-ui");
  mkdirSync(path.join(pkgDir, "dist"), { recursive: true });
  mkdirSync(path.join(pkgDir, "src"), { recursive: true });
  writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({ name: "@coder/docs-ui", version: "0.0.0", private: true, files }),
  );
  writeFileSync(path.join(pkgDir, "LICENSE"), "Proprietary License. All rights reserved.\n");
  writeFileSync(path.join(pkgDir, "dist", "index.js"), "export {};\n");
  writeFileSync(path.join(pkgDir, "dist", "index.d.ts"), "export {};\n");
  writeFileSync(path.join(pkgDir, "src", "index.ts"), "export {};\n");
  return root;
}

test("the pack replaces the packed LICENSE with the configured text", async () => {
  const outDir = mkdtempSync(path.join(tmpdir(), "pack-"));
  const file = await packPackage({
    repoRoot: fakeRepo(["dist"]),
    pkg: "docs-ui",
    version: "0.1.0",
    license: apache,
    outDir,
  });
  assert.equal(await readTarballEntry(file, "package/LICENSE"), apache.text);
});

test("the pack refuses a license without text", async () => {
  await assert.rejects(
    packPackage({
      repoRoot: fakeRepo(["dist"]),
      pkg: "docs-ui",
      version: "0.1.0",
      license: { spdx: "Apache-2.0", text: null },
      outDir: mkdtempSync(path.join(tmpdir(), "pack-")),
    }),
    /license text/,
  );
});

test("adding src to a package's files fails the pack and leaves no tarball", async () => {
  const outDir = mkdtempSync(path.join(tmpdir(), "pack-"));
  await assert.rejects(
    packPackage({
      repoRoot: fakeRepo(["dist", "src"]),
      pkg: "docs-ui",
      version: "0.1.0",
      license: apache,
      outDir,
    }),
    (error) =>
      error.message.includes("not in the allowlist: package/src/index.ts") &&
      error.message.includes("TypeScript source: package/src/index.ts"),
  );
  assert.deepEqual(readdirSync(outDir), []);
});
