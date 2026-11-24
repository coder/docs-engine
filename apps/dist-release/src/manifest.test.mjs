import assert from "node:assert/strict";
import test from "node:test";
import { RELEASE_NODE_RANGE, assertReleaseDependencies, rewriteManifest } from "./manifest.mjs";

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
  assert.doesNotThrow(() => assertReleaseDependencies(out, "0.1.0"));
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
    () => assertReleaseDependencies(bad, "0.1.0"),
    (error) =>
      ["@coder/docs-config", "@coder/docs-ui", "@coder/docs-theme", "@coder/docs-build"].every(
        (n) => error.message.includes(n),
      ),
  );
});

test("an @coder dependency that is not a published package fails after the rewrite", () => {
  const out = rewriteManifest(
    { ...packed, dependencies: { ...packed.dependencies, "@coder/docs-internal": "0.0.0" } },
    { version: "0.1.0", license: { spdx: null } },
  );
  assert.throws(
    () => assertReleaseDependencies(out, "0.1.0"),
    /dependencies\.@coder\/docs-internal is not a published package/,
  );
});

test("a local protocol fails in any dependency field, whatever the package", () => {
  const bad = {
    dependencies: { zod: "catalog:", "@coder/docs-ui": "workspace:*" },
    peerDependencies: { react: "link:../react" },
    optionalDependencies: { sharp: "file:../sharp" },
  };
  assert.throws(
    () => assertReleaseDependencies(bad, "0.1.0"),
    (error) =>
      ["zod", "@coder/docs-ui", "react", "sharp"].every((n) => error.message.includes(`${n} = `)),
  );
});

test("dependency keys come out sorted, whatever order pnpm pack left them in", () => {
  const rewrite = (dependencies) =>
    JSON.stringify(
      rewriteManifest({ ...packed, dependencies }, { version: "0.1.0", license: { spdx: null } }),
    );
  const forward = { "@coder/docs-config": "0.0.0", "@coder/docs-ui": "0.0.0", zod: "4.4.3" };
  const reversed = { zod: "4.4.3", "@coder/docs-ui": "0.0.0", "@coder/docs-config": "0.0.0" };
  assert.equal(rewrite(reversed), rewrite(forward));
  assert.deepEqual(Object.keys(JSON.parse(rewrite(reversed)).dependencies), [
    "@coder/docs-config",
    "@coder/docs-ui",
    "zod",
  ]);
});

test("an npm alias, a git or GitHub spec, a URL, a path or a tarball fails for any package", () => {
  const specs = {
    cfg: "npm:@coder/docs-config@^0.1.0",
    lodash: "npm:lodash@4",
    a: "github:coder/docs-engine",
    b: "git+https://github.com/coder/docs-engine.git",
    c: "git://github.com/coder/docs-engine.git",
    d: "coder/docs-engine",
    e: "https://example.com/e.tgz",
    f: "../f",
    g: "..",
    h: ".",
    i: "./vendor",
    j: "vendor.tgz",
    k: "vendor.TAR",
    l: "vendor.tar.gz",
    m: "~/vendor",
  };
  assert.throws(
    () => assertReleaseDependencies({ dependencies: specs }, "0.1.0"),
    (error) =>
      Object.keys(specs).every((n) =>
        error.message.includes(`dependencies.${n} = ${JSON.stringify(specs[n])}`),
      ),
  );
  assert.doesNotThrow(() =>
    assertReleaseDependencies(
      {
        dependencies: {
          a: "4.4.3",
          b: "^19.0.0",
          c: ">=1 <2 || 3.x",
          d: "latest",
          e: "*",
          f: "~1.2.3",
          g: "1.2.3-tgz",
        },
      },
      "0.1.0",
    ),
  );
});

test("every release manifest supports Node 22.12 and later, whatever the workspace runs on", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: null } });
  assert.equal(RELEASE_NODE_RANGE, ">=22.12");
  assert.deepEqual(out.engines, { node: RELEASE_NODE_RANGE });
});

test("a package that declares another Node range fails and says how to fix it", () => {
  assert.throws(
    () =>
      rewriteManifest(
        { ...packed, engines: { node: "24.x" } },
        { version: "0.1.0", license: { spdx: null } },
      ),
    /@coder\/docs-next declares engines\.node "24\.x", not ">=22\.12"; set it to ">=22\.12" or remove it/,
  );
});

test("a package that declares exactly the release range passes through", () => {
  const out = rewriteManifest(
    { ...packed, engines: { node: RELEASE_NODE_RANGE } },
    { version: "0.1.0", license: { spdx: null } },
  );
  assert.deepEqual(out.engines, { node: RELEASE_NODE_RANGE });
});

test("other engines keys are preserved", () => {
  const out = rewriteManifest(
    { ...packed, engines: { pnpm: ">=10" } },
    { version: "0.1.0", license: { spdx: null } },
  );
  assert.deepEqual(out.engines, { pnpm: ">=10", node: RELEASE_NODE_RANGE });
});
