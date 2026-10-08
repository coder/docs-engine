import assert from "node:assert/strict";
import test from "node:test";
import { finalizeKitLockfile } from "./lockfile.mjs";

const releaseBase = "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/";
const localBase = "http://127.0.0.1:51234/";

const local = `lockfileVersion: '9.0'

pnpmfileChecksum: sha256-abc

importers:
  .:
    dependencies:
      '@coder/docs-ui':
        specifier: ${localBase}coder-docs-ui-0.1.0.tgz
        version: ${localBase}coder-docs-ui-0.1.0.tgz

packages:
  '@coder/docs-ui@${localBase}coder-docs-ui-0.1.0.tgz':
    resolution: {integrity: sha512-XYZ, tarball: ${localBase}coder-docs-ui-0.1.0.tgz}
`;

test("swaps the local base for the release base and keeps the integrity", () => {
  const out = finalizeKitLockfile(local, { localBase, releaseBase });
  assert.ok(!out.includes("127.0.0.1"));
  assert.ok(!out.includes("pnpmfileChecksum"));
  assert.ok(out.includes(`tarball: ${releaseBase}coder-docs-ui-0.1.0.tgz`));
  assert.ok(out.includes("integrity: sha512-XYZ"));
});

test("a leftover local URL fails", () => {
  assert.throws(
    () =>
      finalizeKitLockfile(`${local}  extra: http://127.0.0.1:9/x.tgz\n`, {
        localBase,
        releaseBase,
      }),
    /127\.0\.0\.1/,
  );
});
