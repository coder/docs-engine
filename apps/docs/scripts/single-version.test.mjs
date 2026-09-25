import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertPublishInputs,
  normalizeBasePath,
  singleVersionFromEnv,
  stableBuildId,
  versionAssetPrefix,
} from "./single-version.mjs";

test("no DOCS_VERSION_ID means no single version", () => {
  assert.equal(singleVersionFromEnv({}), undefined);
  assert.equal(singleVersionFromEnv({ DOCS_VERSION_ID: "" }), undefined);
});

test("a line, a tag, and main build from the environment", () => {
  assert.deepEqual(
    singleVersionFromEnv({
      DOCS_VERSION_ID: "2.36",
      DOCS_VERSION_REF: "release/2.36",
      DOCS_VERSION_CHANNEL: "stable",
    }),
    { id: "2.36", label: "v2.36", ref: "release/2.36", channel: "stable" },
  );
  assert.deepEqual(
    singleVersionFromEnv({ DOCS_VERSION_ID: "2.36.4", DOCS_VERSION_REF: "v2.36.4" }),
    { id: "2.36.4", label: "v2.36.4", ref: "v2.36.4" },
  );
  assert.deepEqual(singleVersionFromEnv({ DOCS_VERSION_ID: "main", DOCS_VERSION_REF: "main" }), {
    id: "main",
    label: "main",
    ref: "main",
    channel: "development",
  });
});

test("DOCS_VERSION_ROOT marks the mainline line as latest", () => {
  const version = singleVersionFromEnv({
    DOCS_VERSION_ID: "2.37",
    DOCS_VERSION_REF: "release/2.37",
    DOCS_VERSION_ROOT: "1",
    DOCS_VERSION_CHANNEL: "mainline",
  });
  assert.equal(version?.latest, true);
  assert.equal(
    singleVersionFromEnv({ DOCS_VERSION_ID: "2.36", DOCS_VERSION_REF: "release/2.36" })?.latest,
    undefined,
  );
});

test("an explicit label wins and bad inputs throw", () => {
  assert.equal(
    singleVersionFromEnv({
      DOCS_VERSION_ID: "2.36",
      DOCS_VERSION_REF: "release/2.36",
      DOCS_VERSION_LABEL: "Coder 2.36",
    })?.label,
    "Coder 2.36",
  );
  assert.throws(() => singleVersionFromEnv({ DOCS_VERSION_ID: "2.36" }), /DOCS_VERSION_REF/);
  assert.throws(
    () => singleVersionFromEnv({ DOCS_VERSION_ID: "release/2.36", DOCS_VERSION_REF: "x" }),
    /DOCS_VERSION_ID/,
  );
  assert.throws(
    () =>
      singleVersionFromEnv({
        DOCS_VERSION_ID: "2.36",
        DOCS_VERSION_REF: "release/2.36",
        DOCS_VERSION_CHANNEL: "gold",
      }),
    /DOCS_VERSION_CHANNEL/,
  );
});

test("normalizeBasePath accepts empty or a single leading-slash path", () => {
  assert.equal(normalizeBasePath(undefined), "");
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("/beta-docs"), "/beta-docs");
  assert.equal(normalizeBasePath("/beta-docs/"), "/beta-docs");
  assert.throws(() => normalizeBasePath("beta-docs"), /leading slash/);
  assert.throws(() => normalizeBasePath("/a//b"), /empty segment/);
});

test("normalizeBasePath rejects traversal segments, percent-encoded or not", () => {
  for (const value of [
    "/..",
    "/.",
    "/a/../b",
    "/a/./b",
    "/a/..",
    "/%2e%2e",
    "/%2E%2E/b",
    "/a/%2e./b",
    "/a/.%2E/b",
    "/a/%2e",
    // An encoded separator escapes the prefix just as well, once something
    // downstream decodes it: the same set apps/router/lib/archive.ts rejects.
    "/beta-docs/..%2f..%2f",
    "/beta-docs/..%2F",
    "/a/%5c../b",
    "/a/..%5C",
  ]) {
    assert.throws(() => normalizeBasePath(value), /traversal segment/, `accepted ${value}`);
  }
  // A dot inside a segment is an ordinary character.
  assert.equal(normalizeBasePath("/docs.beta/v2"), "/docs.beta/v2");
  assert.equal(normalizeBasePath("/...."), "/....");
});

test("assertPublishInputs is a no-op when DOCS_PUBLISH is unset", () => {
  assert.doesNotThrow(() => assertPublishInputs({}));
  assert.doesNotThrow(() => assertPublishInputs({ DOCS_PUBLISH: "0" }));
});

test("assertPublishInputs throws when DOCS_PUBLISH=1 but the single-version env is stripped or incomplete", () => {
  assert.throws(() => assertPublishInputs({ DOCS_PUBLISH: "1" }), /DOCS_VERSION_ID/);
  assert.throws(
    () =>
      assertPublishInputs({
        DOCS_PUBLISH: "1",
        DOCS_VERSION_ID: "2.37",
        DOCS_VERSION_REF: "release/2.37",
      }),
    /DOCS_ROOT/,
  );
  assert.throws(
    () =>
      assertPublishInputs({
        DOCS_PUBLISH: "1",
        DOCS_VERSION_ID: "2.37",
        DOCS_VERSION_REF: "release/2.37",
        DOCS_ROOT: "/tmp/docs",
      }),
    /DOCS_SOURCE_REPO/,
  );
});

test("assertPublishInputs passes a complete single-version publish environment", () => {
  assert.doesNotThrow(() =>
    assertPublishInputs({
      DOCS_PUBLISH: "1",
      DOCS_VERSION_ID: "2.37",
      DOCS_VERSION_REF: "release/2.37",
      DOCS_ROOT: "/tmp/docs",
      DOCS_SOURCE_REPO: "https://github.com/coder/coder",
    }),
  );
});

test("the asset prefix carries the base path and, off the root, the version prefix", () => {
  const root = { id: "2.37", label: "v2.37", ref: "release/2.37", latest: true };
  const line = { id: "2.36", label: "v2.36", ref: "release/2.36" };
  assert.equal(versionAssetPrefix(root, ""), undefined);
  assert.equal(versionAssetPrefix(root, "/beta-docs"), "/beta-docs");
  assert.equal(versionAssetPrefix(line, ""), "/@2.36");
  assert.equal(versionAssetPrefix(line, "/beta-docs"), "/beta-docs/@2.36");
});

const ENGINE = "0123456789abcdef0123456789abcdef01234567";

test("the build id falls back to Next's own without an engine commit and a version", () => {
  assert.equal(stableBuildId({}), null);
  assert.equal(stableBuildId({ DOCS_VERSION_ID: "2.37" }), null);
  assert.equal(stableBuildId({ DOCS_ENGINE_SHA: ENGINE }), null);
  assert.equal(stableBuildId({ DOCS_ENGINE_SHA: "", DOCS_VERSION_ID: "2.37" }), null);
});

test("the build id is the same for every build of one version at one engine commit", () => {
  const env = { DOCS_ENGINE_SHA: ENGINE, DOCS_VERSION_ID: "2.37", DOCS_ROOT: "/a" };
  assert.equal(stableBuildId(env), stableBuildId({ ...env, DOCS_ROOT: "/b" }));
  assert.match(stableBuildId(env), /^[0-9a-f]{20}$/);
});

test("a new engine commit or another version gets a new build id", () => {
  const id = stableBuildId({ DOCS_ENGINE_SHA: ENGINE, DOCS_VERSION_ID: "2.37" });
  assert.notEqual(
    id,
    stableBuildId({ DOCS_ENGINE_SHA: `${ENGINE.slice(0, -1)}8`, DOCS_VERSION_ID: "2.37" }),
  );
  assert.notEqual(id, stableBuildId({ DOCS_ENGINE_SHA: ENGINE, DOCS_VERSION_ID: "2.36" }));
});

test("a salt forces a new build id, for a publish that must reload every open tab", () => {
  const env = { DOCS_ENGINE_SHA: ENGINE, DOCS_VERSION_ID: "2.37" };
  assert.equal(stableBuildId({ ...env, DOCS_BUILD_ID_SALT: "" }), stableBuildId(env));
  assert.notEqual(stableBuildId({ ...env, DOCS_BUILD_ID_SALT: "123-1" }), stableBuildId(env));
  assert.notEqual(
    stableBuildId({ ...env, DOCS_BUILD_ID_SALT: "123-1" }),
    stableBuildId({ ...env, DOCS_BUILD_ID_SALT: "124-1" }),
  );
});

test("the build id never contains 'ad', which ad blockers match in asset paths", () => {
  for (let i = 0; i < 500; i++) {
    const id = stableBuildId({
      DOCS_ENGINE_SHA: i.toString(16).padStart(40, "0"),
      DOCS_VERSION_ID: "2.37",
    });
    assert.doesNotMatch(id, /ad/i);
  }
});
