import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  allowedEntriesFor,
  checkEntries,
  checkPackageEntries,
  listTarball,
  readTarballEntry,
} from "./contents.mjs";

test("a clean package passes", () => {
  assert.deepEqual(
    checkPackageEntries("docs-ui", [
      "package/package.json",
      "package/LICENSE",
      "package/dist/",
      "package/dist/index.js",
      "package/dist/index.d.ts",
      "package/dist/server.d.mts",
      "package/dist/legacy.d.cts",
    ]),
    [],
  );
});

test("source maps and declaration maps fail", () => {
  const problems = checkPackageEntries("docs-ui", [
    "package/dist/index.js.map",
    "package/dist/index.d.ts.map",
  ]);
  assert.deepEqual(problems, [
    "source map: package/dist/index.js.map",
    "source map: package/dist/index.d.ts.map",
  ]);
});

test("a stray file outside the allowlist fails", () => {
  assert.deepEqual(checkPackageEntries("docs-ui", ["package/.env", "package/distractor.js"]), [
    "not in the allowlist: package/.env",
    "not in the allowlist: package/distractor.js",
  ]);
});

test("TypeScript source fails even inside an allowed directory", () => {
  assert.deepEqual(
    checkPackageEntries("docs-ui", [
      "package/dist/index.ts",
      "package/dist/button.tsx",
      "package/dist/server.mts",
      "package/dist/legacy.cts",
    ]),
    [
      "TypeScript source: package/dist/index.ts",
      "TypeScript source: package/dist/button.tsx",
      "TypeScript source: package/dist/server.mts",
      "TypeScript source: package/dist/legacy.cts",
    ],
  );
});

test("the allowlist comes from config, not from the package's files field", () => {
  assert.deepEqual(allowedEntriesFor("docs-config"), [
    "package/package.json",
    "package/README.md",
    "package/LICENSE",
    "package/dist/",
  ]);
  assert.deepEqual(
    checkPackageEntries("docs-ui", ["package/src/index.ts", "package/src/button.css"]),
    [
      "not in the allowlist: package/src/index.ts",
      "TypeScript source: package/src/index.ts",
      "not in the allowlist: package/src/button.css",
    ],
  );
  assert.deepEqual(
    checkPackageEntries("docs-theme", [
      "package/src/index.css",
      "package/src/brand.css",
      "package/assets/favicons/favicon-dark.svg",
      "package/src/tokens.ts",
    ]),
    ["not in the allowlist: package/src/tokens.ts", "TypeScript source: package/src/tokens.ts"],
  );
});

function tarballOf(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "contents-"));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  }
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  return file;
}

test("lists a real tarball", async () => {
  const file = tarballOf({ "package/package.json": "{}", "package/dist/index.js.map": "{}" });
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/dist/index.js.map"));
  assert.deepEqual(checkPackageEntries("docs-ui", entries), [
    "source map: package/dist/index.js.map",
  ]);
});

test("reads one entry back out of a tarball, or null when it is absent", async () => {
  const file = tarballOf({ "package/LICENSE": "Apache License\n" });
  assert.equal(await readTarballEntry(file, "package/LICENSE"), "Apache License\n");
  assert.equal(await readTarballEntry(file, "package/NOTICE"), null);
});

test("checkEntries takes an explicit allowlist", () => {
  assert.deepEqual(checkEntries(["kit/app/page.tsx", "kit/x"], ["kit/app/"]), [
    "not in the allowlist: kit/x",
  ]);
});
