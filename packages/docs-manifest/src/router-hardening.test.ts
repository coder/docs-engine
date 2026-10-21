import assert from "node:assert/strict";
import { test } from "node:test";
import { bannerItemSchema, lineKey, parseManifestItems, tagItemSchema, tagKey } from "./items.js";
import { createManifestReader } from "./reader.js";
import { fixtureItems } from "./test-fixtures.js";
import { isAllowedExternalRedirect, parseVersionRedirectsFile } from "./version-redirects.js";
import { readManifestItems, writeManifestItems } from "./write.js";

test("an external destination under the router's own base paths is refused", () => {
  for (const url of [
    "https://coder.com/docs",
    "https://coder.com/docs/admin",
    "https://coder.com/beta-docs",
    "https://coder.com/beta-docs/v2.38/admin",
    "https://coder.com/Docs/admin",
  ]) {
    assert.equal(isAllowedExternalRedirect(url), false, url);
    assert.throws(
      () => parseVersionRedirectsFile(JSON.stringify([{ source: "a", destination: url }])),
      /redirects:/,
      url,
    );
  }
});

test("other coder.com and github.com destinations, including look-alike prefixes, stay allowed", () => {
  for (const url of [
    "https://coder.com/pricing",
    "https://coder.com/docs-archive/a",
    "https://coder.com/documentation",
    "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
  ]) {
    assert.equal(isAllowedExternalRedirect(url), true, url);
  }
});

const tag = fixtureItems[tagKey("2.36.4")];
const banner = {
  enabled: true,
  legacyBase: "https://coder.com/docs",
  betaBase: "https://coder.com/beta-docs",
};

test("a tag's releaseUrl must be on github.com", () => {
  assert.equal(tagItemSchema.safeParse(tag).success, true);
  for (const releaseUrl of [
    "https://evil.example/coder/coder/releases/tag/v2.36.4",
    "https://github.com.evil.example/coder/coder/releases/tag/v2.36.4",
    "https://user@github.com/coder/coder/releases/tag/v2.36.4",
    "https://github.com:8443/coder/coder/releases/tag/v2.36.4",
  ]) {
    assert.equal(tagItemSchema.safeParse({ ...(tag as object), releaseUrl }).success, false);
  }
});

test("the banner's bases must be on coder.com", () => {
  assert.equal(bannerItemSchema.safeParse(banner).success, true);
  for (const bases of [
    { legacyBase: "https://evil.example/docs" },
    { betaBase: "https://evil.example/beta-docs" },
    { legacyBase: "https://coder.com.evil.example/docs" },
    { legacyBase: "https://user@coder.com/docs" },
    { betaBase: "https://coder.com:8443/beta-docs" },
  ]) {
    assert.equal(bannerItemSchema.safeParse({ ...banner, ...bases }).success, false);
  }
});

const badLine = { ...(fixtureItems[lineKey("2.36")] as object), sha: "not-a-sha" };

test("reading skips one malformed item, reports it, and keeps the rest", () => {
  const skipped: string[] = [];
  const manifest = parseManifestItems(
    { ...fixtureItems, [lineKey("2.36")]: badLine },
    { onInvalidItem: (key) => skipped.push(key) },
  );
  assert.deepEqual(skipped, [lineKey("2.36")]);
  assert.equal(manifest.lines.has("2.36"), false);
  assert.equal(manifest.lines.has("2.37"), true);
  assert.equal(manifest.mainline, "2.37");
});

test("an item stored under another item's key is skipped when reading", () => {
  const skipped: string[] = [];
  const manifest = parseManifestItems(
    { ...fixtureItems, [lineKey("2.36")]: fixtureItems[lineKey("2.37")] },
    { onInvalidItem: (key) => skipped.push(key) },
  );
  assert.deepEqual(skipped, [lineKey("2.36")]);
  assert.equal(manifest.lines.has("2.36"), false);
});

test("writers and publishers still fail on a malformed item", () => {
  assert.throws(
    () => parseManifestItems({ ...fixtureItems, [lineKey("2.36")]: badLine }),
    /line_2-36/,
  );
});

test("the reader serves the other versions when one item is malformed", async () => {
  const skipped: string[] = [];
  const reader = createManifestReader({
    getAll: async () => ({ ...fixtureItems, [lineKey("2.36")]: badLine }),
    onInvalidItem: (key) => skipped.push(key),
  });
  const { manifest } = await reader.read();
  assert.deepEqual([...manifest.lines.keys()], ["2.37"]);
  assert.deepEqual(skipped, [lineKey("2.36")]);
});

test("a Global Config id that is not ecfg_ plus alphanumerics never reaches the API path", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    calls.push(String(input));
    return new Response("{}", { status: 200 });
  };
  for (const configId of ["ecfg_1/../../x", "ecfg_1?x=1", "ecfg_", "abc", "ecfg_1#", ""]) {
    const target = { configId, teamId: "team_abc", token: "t", fetch: fetchImpl };
    await assert.rejects(readManifestItems(target), /configId/, configId);
    await assert.rejects(
      writeManifestItems(target, [{ key: "mainline", value: "2.37" }]),
      /configId/,
      configId,
    );
  }
  assert.deepEqual(calls, []);
});
