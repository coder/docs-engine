import assert from "node:assert/strict";
import test from "node:test";
import {
  PUBLISHED_PACKAGES,
  kitTarballName,
  packageTarballName,
  releaseBaseUrl,
} from "./config.mjs";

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
