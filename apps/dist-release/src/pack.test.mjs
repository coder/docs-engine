import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listTarball, readTarballEntry } from "./contents.mjs";
import { buildPackagesWithoutMaps, packPackage } from "./pack.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const apache = { spdx: "Apache-2.0", text: "Apache License\n" };
const newOutDir = () => mkdtempSync(path.join(tmpdir(), "pack-"));
const packedManifest = async (file) =>
  JSON.parse(await readTarballEntry(file, "package/package.json"));

test(
  "packs a package with release URLs, the version, and nothing left from an earlier build",
  { timeout: 600_000 },
  async () => {
    const stale = path.join(repoRoot, "packages", "docs-ui", "dist", "renamed-away.js");
    mkdirSync(path.dirname(stale), { recursive: true });
    writeFileSync(stale, "export {};\n//# sourceMappingURL=renamed-away.js.map\n");
    writeFileSync(`${stale}.map`, "{}");
    await buildPackagesWithoutMaps(repoRoot);
    const file = await packPackage({
      repoRoot,
      pkg: "docs-ui",
      version: "0.1.0",
      license: apache,
      outDir: newOutDir(),
    });
    assert.equal(path.basename(file), "coder-docs-ui-0.1.0.tgz");
    assert.equal(await readTarballEntry(file, "package/LICENSE"), apache.text);
    const entries = await listTarball(file);
    assert.ok(entries.includes("package/dist/index.js"));
    assert.ok(!entries.some((e) => e.endsWith(".map") || e.includes("renamed-away")));
    const manifest = await packedManifest(file);
    assert.equal(manifest.version, "0.1.0");
    assert.equal(manifest.license, "Apache-2.0");
    assert.equal(manifest.private, true);
    assert.equal(
      manifest.dependencies["@coder/docs-config"],
      "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-config-0.1.0.tgz",
    );
    assert.ok(!JSON.stringify(manifest).includes("catalog:"));
    assert.ok(!JSON.stringify(manifest).includes("workspace:"));
  },
);

function fakeRepo(files, extra = {}) {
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
  for (const [name, body] of Object.entries(extra)) writeFileSync(path.join(pkgDir, name), body);
  return root;
}

const packFake = (repo, outDir = newOutDir(), license = apache) =>
  packPackage({ repoRoot: repo, pkg: "docs-ui", version: "0.1.0", license, outDir });

test("the pack replaces the packed LICENSE with the configured text and keeps private", async () => {
  const file = await packFake(fakeRepo(["dist"]));
  assert.equal(await readTarballEntry(file, "package/LICENSE"), apache.text);
  assert.equal((await packedManifest(file)).private, true);
});

test("the pack refuses a license without text", async () => {
  await assert.rejects(
    packFake(fakeRepo(["dist"]), newOutDir(), { spdx: "Apache-2.0", text: null }),
    /license text/,
  );
});

test("adding src to a package's files fails the pack and leaves no tarball", async () => {
  const outDir = newOutDir();
  await assert.rejects(
    packFake(fakeRepo(["dist", "src"]), outDir),
    (error) =>
      error.message.includes("not in the allowlist: package/src/index.ts") &&
      error.message.includes("TypeScript source: package/src/index.ts"),
  );
  assert.deepEqual(readdirSync(outDir), []);
});

test("a source map in dist fails the pack and leaves no tarball", async () => {
  const outDir = newOutDir();
  await assert.rejects(
    packFake(fakeRepo(["dist"], { "dist/index.js.map": "{}" }), outDir),
    /source map: package\/dist\/index\.js\.map/,
  );
  assert.deepEqual(readdirSync(outDir), []);
});

test("an inline sourceMappingURL fails the pack", async () => {
  await assert.rejects(
    packFake(
      fakeRepo(["dist"], {
        "dist/index.js": "export {};\n//# sourceMappingURL=data:application/json;base64,e30=\n",
      }),
    ),
    /source map reference: dist\/index\.js/,
  );
});

test("packing the same input twice gives the same bytes", async () => {
  const repo = fakeRepo(["dist"]);
  const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  const first = sha(await packFake(repo));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  writeFileSync(path.join(repo, "packages", "docs-ui", "dist", "index.js"), "export {};\n");
  assert.equal(sha(await packFake(repo)), first);
});
