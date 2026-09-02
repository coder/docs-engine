import assert from "node:assert/strict";
import test from "node:test";
import type { DocSource, DocVersion, VersionsProvider } from "./index.js";
import { parseVersions } from "./index.js";

const valid: unknown = [
  { id: "next", label: "Next", ref: "main", hidden: true },
  { id: "2.20", label: "2.20 (latest)", ref: "v2.20.1", latest: true },
  { id: "2.19", label: "2.19", ref: "v2.19.4" },
];

test("parseVersions accepts a valid list and preserves flags", () => {
  const versions = parseVersions(valid);
  assert.equal(versions.length, 3);
  assert.equal(versions[1]?.latest, true);
  assert.equal(versions[0]?.hidden, true);
  assert.equal(versions[2]?.latest, undefined);
});

test("parseVersions requires exactly one latest", () => {
  assert.throws(() => parseVersions([{ id: "a", label: "A", ref: "main" }]));
  assert.throws(() =>
    parseVersions([
      { id: "a", label: "A", ref: "r1", latest: true },
      { id: "b", label: "B", ref: "r2", latest: true },
    ]),
  );
});

test("parseVersions rejects duplicate ids", () => {
  assert.throws(() =>
    parseVersions([
      { id: "x", label: "X", ref: "r1", latest: true },
      { id: "x", label: "X2", ref: "r2" },
    ]),
  );
});

test("parseVersions rejects a version id that is a path-prefix of another", () => {
  // Routing matches ids across URL segments longest-first, so "nick" and
  // "nick/my-branch" collide: /@nick/my-branch/... would serve either version.
  assert.throws(() =>
    parseVersions([
      { id: "nick", label: "nick", ref: "nick", latest: true },
      { id: "nick/my-branch", label: "nick/my-branch", ref: "nick/my-branch" },
    ]),
  );
  // A string prefix that is not a path-prefix is fine ("2.2" vs "2.20").
  const parsed = parseVersions([
    { id: "2.2", label: "2.2", ref: "v2.2.0", latest: true },
    { id: "2.20", label: "2.20", ref: "v2.20.1" },
  ]);
  assert.equal(parsed.length, 2);
});

test("parseVersions rejects malformed entries", () => {
  assert.throws(() => parseVersions([{ id: "", label: "A", ref: "main", latest: true }]));
  assert.throws(() => parseVersions([{ id: "a", ref: "main", latest: true }]));
  assert.throws(() => parseVersions("nope"));
});

test("parseVersions allows an empty list", () => {
  assert.deepEqual(parseVersions([]), []);
});

test("parseVersions accepts an optional channel and rejects unknown ones", () => {
  const parsed = parseVersions([
    { id: "2.20", label: "2.20", ref: "v2.20.1", channel: "mainline", latest: true },
    { id: "2.19", label: "2.19", ref: "v2.19.4", channel: "stable" },
  ]);
  assert.equal(parsed[0]?.channel, "mainline");
  assert.equal(parsed[1]?.channel, "stable");
  assert.throws(() =>
    parseVersions([{ id: "x", label: "X", ref: "r", channel: "beta", latest: true }]),
  );
});

test("a VersionsProvider implementation satisfies the contract at runtime", async () => {
  const versions: DocVersion[] = parseVersions(valid);
  const source: DocSource = {
    files: [{ path: "index.md", content: "# Home" }],
    manifest: { versions: ["main"], routes: [{ title: "Home", path: "./index.md" }] },
    images: [{ path: "/images/logo.svg", sourcePath: "/abs/logo.svg" }],
  };
  const provider: VersionsProvider = {
    listVersions: async () => versions,
    loadVersion: async () => source,
  };

  const listed = await provider.listVersions();
  assert.equal(listed.length, 3);
  const loaded = await provider.loadVersion(listed[1] as DocVersion);
  assert.equal(loaded.files[0]?.path, "index.md");
  assert.equal(loaded.manifest.routes[0]?.title, "Home");
});
