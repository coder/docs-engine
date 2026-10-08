import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { checkFinalizedLockfile } from "./smoke.mjs";

const lockfile = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      is-number:
        specifier: 7.0.0
        version: 7.0.0

packages:

  is-number@7.0.0:
    resolution: {integrity: sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==}
    engines: {node: '>=0.12.0'}

snapshots:

  is-number@7.0.0: {}
`;

function fixtureKit(isNumber) {
  const dir = mkdtempSync(path.join(tmpdir(), "finalized-kit-"));
  const manifest = {
    name: "fixture-kit",
    private: true,
    packageManager: "pnpm@10.33.2",
    dependencies: { "is-number": isNumber },
  };
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest));
  writeFileSync(path.join(dir, "pnpm-lock.yaml"), lockfile);
  // Must be ignored: the published kit ships without the local pnpmfile.
  writeFileSync(path.join(dir, ".pnpmfile.cjs"), "throw new Error('pnpmfile loaded');\n");
  return dir;
}

const scratch = () => path.join(mkdtempSync(path.join(tmpdir(), "finalized-")), "kit");

test("a finalized lockfile that matches the manifest passes", async () => {
  await checkFinalizedLockfile(fixtureKit("7.0.0"), scratch());
});

test("a finalized lockfile that doesn't match the manifest fails", async () => {
  await assert.rejects(
    checkFinalizedLockfile(fixtureKit("6.0.0"), scratch()),
    /ERR_PNPM_OUTDATED_LOCKFILE/,
  );
});
