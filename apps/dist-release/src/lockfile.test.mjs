import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSubsetOfWorkspace,
  finalizeKitLockfile,
  resolvedVersions,
  seedLockfile,
} from "./lockfile.mjs";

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

const workspace = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

catalogs:
  default:
    next:
      specifier: 16.3.6
      version: 16.3.6

importers:
  apps/docs:
    dependencies:
      mdast-util-to-markdown:
        specifier: ^2.0.0
        version: 2.1.2

packages:
  '@types/react@19.2.17':
    resolution: {integrity: sha512-A}
  mdast-util-to-markdown@2.1.2:
    resolution: {integrity: sha512-B}
    deprecated: Use foo@2 instead

snapshots:
  mdast-util-to-markdown@2.1.2:
    dependencies:
      zwitch: 2.0.4
`;

test("reads each package's resolved versions from the packages section only", () => {
  assert.deepEqual(
    resolvedVersions(workspace),
    new Map([
      ["@types/react", new Set(["19.2.17"])],
      ["mdast-util-to-markdown", new Set(["2.1.2"])],
    ]),
  );
});

test("the seed keeps the workspace's resolutions but drops its importers and catalogs", () => {
  const seed = seedLockfile(workspace);
  assert.ok(!seed.includes("importers:"));
  assert.ok(!seed.includes("apps/docs"));
  assert.ok(!seed.includes("catalogs:"));
  assert.deepEqual(resolvedVersions(seed), resolvedVersions(workspace));
  assert.ok(seed.includes("snapshots:\n  mdast-util-to-markdown@2.1.2:"));
});

test("a kit version the workspace never resolved fails", () => {
  const kit = workspace.replaceAll("mdast-util-to-markdown@2.1.2", "mdast-util-to-markdown@2.2.0");
  assert.throws(
    () => assertSubsetOfWorkspace(kit, workspace, releaseBase),
    /mdast-util-to-markdown: 2\.2\.0 \(workspace has 2\.1\.2\)/,
  );
});

const withPackage = (key) =>
  workspace.replace(
    "\nsnapshots:",
    `  '${key}':\n    resolution: {integrity: sha512-C}\n\nsnapshots:`,
  );

test("@coder packages from the release pass alongside the workspace's versions", () => {
  const kit = withPackage(`@coder/docs-ui@${releaseBase}coder-docs-ui-0.1.0.tgz`);
  assert.doesNotThrow(() => assertSubsetOfWorkspace(kit, workspace, releaseBase));
});

test("a third-party package the workspace never resolved fails", () => {
  const kit = withPackage("left-pad@1.3.0");
  assert.throws(
    () => assertSubsetOfWorkspace(kit, workspace, releaseBase),
    /left-pad: 1\.3\.0 \(workspace has none\)/,
  );
});

test("an @coder package from anywhere but the release fails", () => {
  const kit = withPackage("@coder/docs-ui@https://example.com/coder-docs-ui-0.1.0.tgz");
  assert.throws(() => assertSubsetOfWorkspace(kit, workspace, releaseBase), /@coder\/docs-ui/);
});

test("a kit lockfile with no parsable packages fails", () => {
  assert.throws(
    () => assertSubsetOfWorkspace("lockfileVersion: '9.0'\n", workspace, releaseBase),
    /no packages/,
  );
});
