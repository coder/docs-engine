import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { writeSha256Sums } from "./sums.mjs";

function dirWith(...names) {
  const dir = mkdtempSync(path.join(tmpdir(), "sums-"));
  for (const name of names) writeFileSync(path.join(dir, name), name);
  return dir;
}

test("SHA256SUMS lists the expected assets, sorted, in sha256sum format", async () => {
  const dir = dirWith("b.tgz", "a.tgz");
  const file = await writeSha256Sums(dir, ["b.tgz", "a.tgz"]);
  const hex = (s) => createHash("sha256").update(s).digest("hex");
  assert.equal(readFileSync(file, "utf8"), `${hex("a.tgz")}  a.tgz\n${hex("b.tgz")}  b.tgz\n`);
});

test("a file that is not an expected asset fails, naming it", async () => {
  for (const stray of ["notes.txt", "c.tgz", ".pnpmfile.cjs"]) {
    const dir = dirWith("a.tgz", stray);
    await assert.rejects(writeSha256Sums(dir, ["a.tgz"]), new RegExp(`unexpected: ${stray}`));
    assert.ok(!existsSync(path.join(dir, "SHA256SUMS")));
  }
});

test("a missing asset fails, naming it", async () => {
  await assert.rejects(writeSha256Sums(dirWith("a.tgz"), ["a.tgz", "b.tgz"]), /missing: b\.tgz/);
});
