import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assembleKit,
  assertCoderDepsArePublished,
  assertNoCoderDevDependencies,
  checkVendoredImports,
} from "./kit.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test(
  "the kit holds the offline app, vendored scripts, and URL dependencies",
  { timeout: 300_000 },
  async () => {
    const kitDir = await assembleKit({
      repoRoot,
      version: "0.1.0",
      license: { spdx: null, text: null },
      workDir: mkdtempSync(path.join(tmpdir(), "kit-")),
    });
    const manifest = JSON.parse(readFileSync(path.join(kitDir, "package.json"), "utf8"));
    assert.equal(manifest.name, "coder-docs-builder");
    assert.equal(
      manifest.scripts.build,
      "next build && node scripts/vendor/relocate-twins.mjs out",
    );
    const root = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    assert.equal(manifest.packageManager, root.packageManager);
    for (const [name, spec] of Object.entries(manifest.dependencies)) {
      if (name.startsWith("@coder/"))
        assert.match(
          spec,
          /^https:\/\/github\.com\/coder\/docs-engine-dist\/releases\/download\/v0\.1\.0\//,
        );
      assert.ok(!spec.startsWith("catalog:") && !spec.startsWith("workspace:"), name);
    }
    assert.ok(existsSync(path.join(kitDir, "scripts/vendor/relocate-twins.mjs")));
    assert.ok(existsSync(path.join(kitDir, "scripts/vendor/archive-layout-helpers.mjs")));
    assert.ok(existsSync(path.join(kitDir, "fixtures/docs/manifest.json")));
    for (const gone of [
      "vercel.json",
      "scripts/build-output.mjs",
      "scripts/sync-helpers.test.mjs",
    ]) {
      assert.ok(!existsSync(path.join(kitDir, gone)), gone);
    }
  },
);

function kitImporting(specifier) {
  const kitDir = mkdtempSync(path.join(tmpdir(), "kit-imports-"));
  mkdirSync(path.join(kitDir, "scripts/vendor"), { recursive: true });
  writeFileSync(
    path.join(kitDir, "scripts/vendor/x.mjs"),
    `import path from "node:path";\nimport { y } from ${JSON.stringify(specifier)};\n`,
  );
  return kitDir;
}

const manifest = { name: "coder-docs-builder", dependencies: { next: "16.0.0" } };

test("a vendored relative import that is not vendored fails", () => {
  assert.throws(
    () => checkVendoredImports(kitImporting("./missing.mjs"), manifest),
    /\.\/missing\.mjs/,
  );
});

test("a vendored bare import that is not a kit dependency fails", () => {
  assert.throws(() => checkVendoredImports(kitImporting("left-pad"), manifest), /left-pad/);
});

test("a vendored @coder import becomes a kit dependency", () => {
  const out = checkVendoredImports(kitImporting("@coder/docs-manifest/version-segment"), manifest);
  assert.ok("@coder/docs-manifest" in out.dependencies);
  assert.equal(out.dependencies.next, "16.0.0");
  assert.equal(manifest.dependencies["@coder/docs-manifest"], undefined, "input left untouched");
});

test("an @coder dependency that is not published fails, naming it", () => {
  assert.throws(
    () =>
      assertCoderDepsArePublished({
        dependencies: { "@coder/docs-ui": "*", "@coder/docs-private": "*" },
        peerDependencies: { "@coder/offlinedocs": "*" },
      }),
    (error) =>
      error.message.includes("@coder/docs-private") &&
      error.message.includes("@coder/offlinedocs") &&
      !error.message.includes("@coder/docs-ui"),
  );
  assert.doesNotThrow(() =>
    assertCoderDepsArePublished({ dependencies: { "@coder/docs-ui": "*" } }),
  );
});

test("a vendored script that reads import.meta passes", () => {
  const kitDir = mkdtempSync(path.join(tmpdir(), "kit-imports-"));
  mkdirSync(path.join(kitDir, "scripts/vendor"), { recursive: true });
  writeFileSync(
    path.join(kitDir, "scripts/vendor/x.mjs"),
    'import { fileURLToPath } from "node:url";\nconsole.log(fileURLToPath(import.meta.url));\n',
  );
  assert.deepEqual(checkVendoredImports(kitDir, manifest), manifest);
});

test("an @coder devDependency fails, naming it, because the kit would resolve it from npm", () => {
  assert.throws(
    () =>
      assertNoCoderDevDependencies({
        devDependencies: { tsx: "^4", "@coder/docs-ui": "0.0.0", "@coder/docs-lint": "0.0.0" },
      }),
    (error) =>
      error.message.includes("@coder/docs-ui") &&
      error.message.includes("@coder/docs-lint") &&
      !error.message.includes("tsx"),
  );
  assert.doesNotThrow(() => assertNoCoderDevDependencies({ devDependencies: { tsx: "^4" } }));
  assert.doesNotThrow(() => assertNoCoderDevDependencies({}));
});
