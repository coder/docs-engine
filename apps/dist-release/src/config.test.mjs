import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  LICENSE,
  PACKAGE_ALLOW,
  PUBLISHED_PACKAGES,
  kitTarballName,
  packageTarballName,
  releaseBaseUrl,
  releaseTarballNames,
} from "./config.mjs";

test("a release ships the dist repository's license, pointed to from each manifest", () => {
  assert.equal(LICENSE.spdx, "SEE LICENSE IN LICENSE");
  assert.equal(
    LICENSE.text,
    readFileSync(new URL("../dist-repo/LICENSE", import.meta.url), "utf8"),
  );
  assert.match(LICENSE.text, /^License Agreement\n/);
  assert.doesNotMatch(LICENSE.text, /USAGE DATA/);
});

test("the repository's own LICENSE is the same agreement the releases ship", () => {
  assert.equal(readFileSync(new URL("../../../LICENSE", import.meta.url), "utf8"), LICENSE.text);
});

test("release URLs and asset names", () => {
  assert.equal(
    releaseBaseUrl("0.1.0"),
    "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/",
  );
  assert.equal(packageTarballName("docs-config", "0.1.0"), "coder-docs-config-0.1.0.tgz");
  assert.equal(kitTarballName("0.1.0"), "coder-docs-builder-0.1.0.tgz");
});

test("the published packages are exactly the spec's list", () => {
  assert.deepEqual(PUBLISHED_PACKAGES, [
    "docs-build",
    "docs-config",
    "docs-manifest",
    "docs-next",
    "docs-sources",
    "docs-theme",
    "docs-transforms",
    "docs-ui",
  ]);
});

test("the release tarballs are every published package plus the kit", () => {
  assert.deepEqual(releaseTarballNames("0.1.0"), [
    "coder-docs-build-0.1.0.tgz",
    "coder-docs-config-0.1.0.tgz",
    "coder-docs-manifest-0.1.0.tgz",
    "coder-docs-next-0.1.0.tgz",
    "coder-docs-sources-0.1.0.tgz",
    "coder-docs-theme-0.1.0.tgz",
    "coder-docs-transforms-0.1.0.tgz",
    "coder-docs-ui-0.1.0.tgz",
    "coder-docs-builder-0.1.0.tgz",
  ]);
});

test("the allowlist names a path set for each published package and nothing else", () => {
  for (const pkg of Object.keys(PACKAGE_ALLOW)) {
    assert.ok(pkg === "default" || PUBLISHED_PACKAGES.includes(pkg), pkg);
  }
  assert.deepEqual(PACKAGE_ALLOW.default, ["dist/"]);
});
