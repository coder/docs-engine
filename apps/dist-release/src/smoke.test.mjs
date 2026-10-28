import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir.mjs";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.mjs");

test(
  "a dry run packs, smoke-builds the kit, and writes every asset",
  { skip: !process.env.DIST_SMOKE, timeout: 1_800_000 },
  () => {
    const out = tempDir("dry-");
    execFileSync("node", [cli, "build", "--tag", "v0.0.0", "--out", out], { stdio: "inherit" });
    for (const f of ["coder-docs-builder-0.0.0.tgz", "coder-docs-config-0.0.0.tgz", "SHA256SUMS"]) {
      assert.ok(existsSync(path.join(out, f)), f);
    }
  },
);
