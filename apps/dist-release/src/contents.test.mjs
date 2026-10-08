import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { allowedEntriesFor, checkEntries, listTarball } from "./contents.mjs";

const manifest = { files: ["dist"] };

test("a clean package passes", () => {
  const allowed = allowedEntriesFor(manifest);
  assert.deepEqual(
    checkEntries(
      [
        "package/package.json",
        "package/LICENSE",
        "package/dist/",
        "package/dist/index.js",
        "package/dist/index.d.ts",
      ],
      allowed,
    ),
    [],
  );
});

test("source maps and declaration maps fail", () => {
  const problems = checkEntries(
    ["package/dist/index.js.map", "package/dist/index.d.ts.map"],
    allowedEntriesFor(manifest),
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /\.map/);
});

test("a stray file outside the allowlist fails", () => {
  const problems = checkEntries(
    ["package/.env", "package/src/index.ts", "package/distractor.js"],
    allowedEntriesFor(manifest),
  );
  assert.equal(problems.length, 3);
});

test("lists a real tarball", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "contents-"));
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  writeFileSync(path.join(dir, "package", "package.json"), "{}");
  writeFileSync(path.join(dir, "package", "dist", "index.js.map"), "{}");
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/dist/index.js.map"));
  assert.deepEqual(checkEntries(entries, allowedEntriesFor(manifest)).length, 1);
});
