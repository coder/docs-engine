import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import { listTarball, readTarballEntry } from "./contents.mjs";
import { RELEASE_NODE_RANGE } from "./manifest.mjs";
import { needsGitleaks } from "./gitleaks-probe.mjs";
import { checkTarball, packPackage, removePublishedDist } from "./pack.mjs";
import { tempDir } from "./temp-dir.mjs";

const apache = { spdx: "Apache-2.0", text: "Apache License\n" };
const base = "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/";
const newOutDir = () => tempDir("pack-");
const packedManifest = async (file) =>
  JSON.parse(await readTarballEntry(file, "package/package.json"));
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

// A throwaway pnpm workspace, so no test writes into this repository's packages.
function fakeRepo(
  files,
  {
    extra = {},
    dependencies = { "@coder/docs-config": "workspace:*", "@coder/docs-theme": "workspace:*" },
  } = {},
) {
  const root = tempDir("fake-repo-");
  writeJson(path.join(root, "package.json"), { name: "fake-root", private: true });
  writeFileSync(
    path.join(root, "pnpm-workspace.yaml"),
    'packages:\n  - "packages/*"\ncatalog:\n  zod: 4.4.3\n',
  );
  const pkgDir = path.join(root, "packages", "docs-ui");
  for (const name of Object.keys(dependencies).filter((n) => n.startsWith("@coder/"))) {
    const dir = name.slice("@coder/".length);
    writeJson(path.join(root, "packages", dir, "package.json"), { name, version: "0.0.0" });
    mkdirSync(path.join(pkgDir, "node_modules", "@coder"), { recursive: true });
    symlinkSync(path.join("..", "..", "..", dir), path.join(pkgDir, "node_modules", name));
  }
  writeJson(path.join(pkgDir, "package.json"), {
    name: "@coder/docs-ui",
    version: "0.0.0",
    private: true,
    files,
    dependencies,
  });
  writeFileSync(path.join(pkgDir, "LICENSE"), "Proprietary License. All rights reserved.\n");
  mkdirSync(path.join(pkgDir, "dist"), { recursive: true });
  mkdirSync(path.join(pkgDir, "src"), { recursive: true });
  writeFileSync(path.join(pkgDir, "dist", "index.js"), "export {};\n");
  writeFileSync(path.join(pkgDir, "dist", "index.d.ts"), "export {};\n");
  writeFileSync(path.join(pkgDir, "src", "index.ts"), "export {};\n");
  for (const [name, body] of Object.entries(extra)) writeFileSync(path.join(pkgDir, name), body);
  return root;
}

const packFake = (repo, outDir = newOutDir(), license = apache) =>
  packPackage({
    repoRoot: repo,
    pkg: "docs-ui",
    version: "0.1.0",
    license,
    outDir,
    secretScan: { required: false },
  });

test("packs a workspace package with release URLs, catalog versions and the version", async () => {
  const file = await packFake(
    fakeRepo(["dist"], { dependencies: { "@coder/docs-config": "workspace:*", zod: "catalog:" } }),
  );
  assert.equal(path.basename(file), "coder-docs-ui-0.1.0.tgz");
  const manifest = await packedManifest(file);
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.license, "Apache-2.0");
  assert.equal(manifest.private, true);
  assert.deepEqual(manifest.engines, { node: RELEASE_NODE_RANGE });
  assert.deepEqual(manifest.dependencies, {
    "@coder/docs-config": `${base}coder-docs-config-0.1.0.tgz`,
    zod: "4.4.3",
  });
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/dist/index.js"));
  assert.ok(!entries.some((e) => e.startsWith("package/src/")));
});

test("removing the published dist directories leaves every other package alone", async () => {
  const repo = fakeRepo(["dist"]);
  const keep = path.join(repo, "packages", "not-published", "dist", "keep.js");
  mkdirSync(path.dirname(keep), { recursive: true });
  writeFileSync(keep, "export {};\n");
  writeFileSync(path.join(repo, "packages", "docs-ui", "dist", "renamed-away.js"), "");
  await removePublishedDist(repo);
  assert.ok(!existsSync(path.join(repo, "packages", "docs-ui", "dist")));
  assert.ok(existsSync(keep));
});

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

test("a secret in dist fails the pack and leaves no tarball", needsGitleaks, async () => {
  const outDir = newOutDir();
  // Built at run time so no secret-shaped string is committed.
  const key = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
  await assert.rejects(
    packFake(
      fakeRepo(["dist"], { extra: { "dist/leak.env": `AWS_ACCESS_KEY_ID=${key}\n` } }),
      outDir,
    ),
    (error) => error.message.includes("secret (aws-access-token): package/dist/leak.env"),
  );
  assert.deepEqual(readdirSync(outDir), []);
});

test("the secret scan is required by default, so a missing gitleaks fails the pack", async () => {
  const outDir = newOutDir();
  await assert.rejects(
    packPackage({
      repoRoot: fakeRepo(["dist"]),
      pkg: "docs-ui",
      version: "0.1.0",
      license: apache,
      outDir,
      secretScan: { command: "gitleaks-is-not-installed" },
    }),
    /gitleaks is required but was not found/,
  );
  assert.deepEqual(readdirSync(outDir), []);
});

test("a source map in dist fails the pack and leaves no tarball", async () => {
  const outDir = newOutDir();
  await assert.rejects(
    packFake(fakeRepo(["dist"], { extra: { "dist/index.js.map": "{}" } }), outDir),
    /source map: package\/dist\/index\.js\.map/,
  );
  assert.deepEqual(readdirSync(outDir), []);
});

test("an inline sourceMappingURL fails the pack", async () => {
  await assert.rejects(
    packFake(
      fakeRepo(["dist"], {
        extra: {
          "dist/index.js": "export {};\n//# sourceMappingURL=data:application/json;base64,e30=\n",
        },
      }),
    ),
    /source map reference: dist\/index\.js/,
  );
});

test("a comment in shipped JavaScript fails the pack, but // inside a string does not", async () => {
  await assert.rejects(
    packFake(fakeRepo(["dist"], { extra: { "dist/index.js": "// note\nexport {};\n" } })),
    /comment: dist\/index\.js/,
  );
  const file = await packFake(
    fakeRepo(["dist"], { extra: { "dist/index.js": 'export const u = "https://x.test/";\n' } }),
  );
  assert.ok((await listTarball(file)).includes("package/dist/index.js"));
});

test("packing the same input twice gives the same bytes", async () => {
  const repo = fakeRepo(["dist"]);
  const first = sha(await packFake(repo));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  writeFileSync(path.join(repo, "packages", "docs-ui", "dist", "index.js"), "export {};\n");
  assert.equal(sha(await packFake(repo)), first);
});

test("the order of a package's dependencies does not change the bytes", async () => {
  const forward = {
    "@coder/docs-config": "workspace:*",
    "@coder/docs-theme": "workspace:*",
    zod: "catalog:",
  };
  const reversed = Object.fromEntries(Object.entries(forward).reverse());
  assert.equal(
    sha(await packFake(fakeRepo(["dist"], { dependencies: reversed }))),
    sha(await packFake(fakeRepo(["dist"], { dependencies: forward }))),
  );
});

function tarballWith(manifest) {
  const dir = tempDir("check-");
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  writeFileSync(path.join(dir, "package", "package.json"), JSON.stringify(manifest));
  writeFileSync(path.join(dir, "package", "LICENSE"), apache.text);
  writeFileSync(path.join(dir, "package", "dist", "index.js"), "export {};\n");
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  return file;
}

test("the tarball's own version and license must be the release's", async () => {
  const release = { version: "0.1.0", license: apache };
  const good = { name: "@coder/docs-ui", version: "0.1.0", license: "Apache-2.0", private: true };
  assert.deepEqual(await checkTarball("docs-ui", tarballWith(good), release), []);
  assert.deepEqual(
    await checkTarball(
      "docs-ui",
      tarballWith({ ...good, version: "0.0.9", license: "UNLICENSED" }),
      release,
    ),
    [
      'package/package.json version is "0.0.9", not "0.1.0"',
      'package/package.json license is "UNLICENSED", not "Apache-2.0"',
    ],
  );
  assert.deepEqual(
    await checkTarball("docs-ui", tarballWith({ ...good, license: undefined }), {
      version: "0.1.0",
      license: { spdx: null, text: apache.text },
    }),
    ['package/package.json license is undefined, not "UNLICENSED"'],
  );
});
