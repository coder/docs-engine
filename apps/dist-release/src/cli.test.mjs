import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LICENSE } from "./config.mjs";
import { tempDir } from "./temp-dir.mjs";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.mjs");
const build = (...args) =>
  spawnSync(process.execPath, [cli, "build", "--tag", "v0.1.0", ...args], { encoding: "utf8" });

test(
  "--release refuses to run while the license is unset",
  { skip: LICENSE.spdx && LICENSE.text ? "the license is set" : false },
  () => {
    const result = build("--out", tempDir("cli-"), "--release");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /LICENSE\.spdx and LICENSE\.text/);
  },
);

test("a non-empty --out is refused before anything is built", () => {
  const out = tempDir("cli-");
  writeFileSync(path.join(out, "stale.tgz"), "old");
  const result = build("--out", out);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /is not empty/);
});

test("a bad tag is refused with one line and no stack trace", () => {
  const result = spawnSync(
    process.execPath,
    [cli, "build", "--tag", "v01.0.0", "--out", tempDir("cli-")],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, 'not a release tag (want vMAJOR.MINOR.PATCH): "v01.0.0"\n');
});
