import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { writeSha256Sums } from "./sums.mjs";

test("SHA256SUMS lists every tarball, sorted, in sha256sum format", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sums-"));
  writeFileSync(path.join(dir, "b.tgz"), "bee");
  writeFileSync(path.join(dir, "a.tgz"), "ay");
  writeFileSync(path.join(dir, "notes.txt"), "skip");
  const file = await writeSha256Sums(dir);
  const hex = (s) => createHash("sha256").update(s).digest("hex");
  assert.equal(readFileSync(file, "utf8"), `${hex("ay")}  a.tgz\n${hex("bee")}  b.tgz\n`);
});
