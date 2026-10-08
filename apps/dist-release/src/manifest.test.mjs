import assert from "node:assert/strict";
import test from "node:test";
import { assertCoderDepsAreReleaseUrls, rewriteManifest } from "./manifest.mjs";

const base = "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/";

// The shape pnpm pack leaves behind: workspace:* already turned into a plain version.
const packed = {
  name: "@coder/docs-next",
  version: "0.0.0",
  private: true,
  license: "UNLICENSED",
  scripts: { build: "tsc" },
  dependencies: { "@coder/docs-config": "0.0.0", "@coder/docs-ui": "0.0.0", zod: "4.4.3" },
  peerDependencies: { react: "19.2.7" },
  devDependencies: { typescript: "5.9.3" },
};

test("every @coder dependency becomes the same release's URL", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: "Apache-2.0" } });
  assert.deepEqual(out.dependencies, {
    "@coder/docs-config": `${base}coder-docs-config-0.1.0.tgz`,
    "@coder/docs-ui": `${base}coder-docs-ui-0.1.0.tgz`,
    zod: "4.4.3",
  });
  assert.deepEqual(out.peerDependencies, { react: "19.2.7" });
  assert.equal(out.version, "0.1.0");
  assert.equal(out.license, "Apache-2.0");
  assert.equal(out.private, true);
  assert.equal(out.devDependencies, undefined);
  assert.equal(out.scripts, undefined);
  assert.equal(packed.version, "0.0.0", "input left untouched");
});

test("an unset license stamps UNLICENSED, and scripts can be kept", () => {
  const out = rewriteManifest(packed, {
    version: "0.1.0",
    license: { spdx: null },
    keepScripts: true,
  });
  assert.equal(out.license, "UNLICENSED");
  assert.deepEqual(out.scripts, { build: "tsc" });
});

test("a rewritten manifest passes the check", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: null } });
  assert.doesNotThrow(() => assertCoderDepsAreReleaseUrls(out, "0.1.0"));
});

test("a range, a workspace protocol, another release or a lookalike host fails, naming each", () => {
  const bad = {
    dependencies: {
      "@coder/docs-config": "^0.1.0",
      "@coder/docs-ui": "workspace:*",
    },
    peerDependencies: {
      "@coder/docs-theme": `${base.replace("v0.1.0", "v0.0.9")}coder-docs-theme-0.0.9.tgz`,
    },
    optionalDependencies: { "@coder/docs-build": "https://example.com/coder-docs-build-0.1.0.tgz" },
  };
  assert.throws(
    () => assertCoderDepsAreReleaseUrls(bad, "0.1.0"),
    (error) =>
      ["@coder/docs-config", "@coder/docs-ui", "@coder/docs-theme", "@coder/docs-build"].every(
        (n) => error.message.includes(n),
      ),
  );
});
