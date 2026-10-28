import assert from "node:assert/strict";
import { test } from "node:test";
import { republishRefs } from "./republish-refs.mjs";

const SHA = "a".repeat(40);
const store = "https://abc123.private.blob.vercel-storage.com";
const version = (id, ref, extra = {}) => ({
  id,
  ref,
  sha: SHA,
  deployment: `${store}/versions/${id}/${SHA}`,
  publishedAt: "2026-10-01T00:00:00Z",
  ...extra,
});
const line = (id) => version(id, `release/${id}`, { label: `v${id}` });
const tag = (id) => version(id, `v${id}`, { line: id.split(".").slice(0, 2).join(".") });

const manifest = (support = { 2.38: "mainline", 2.37: "stable", 2.34: "esr" }) => ({
  "line_2-34": line("2.34"),
  "line_2-35": line("2.35"),
  "line_2-37": line("2.37"),
  "line_2-38": line("2.38"),
  "line_2-39": line("2.39"),
  "tag_2-34-15": tag("2.34.15"),
  "tag_2-35-12": tag("2.35.12"),
  "tag_2-37-7": tag("2.37.7"),
  "tag_2-38-3": tag("2.38.3"),
  "tag_2-20-1": tag("2.20.1"),
  dev_main: version("main", "main"),
  mainline: "2.38",
  support,
});

test("all is every line and main, main and the mainline first, then newest first", () => {
  assert.deepEqual(republishRefs(manifest()), [
    "main",
    "release/2.38",
    "release/2.39",
    "release/2.37",
    "release/2.35",
    "release/2.34",
  ]);
});

test("supported is main, the development line and the support matrix's lines", () => {
  assert.deepEqual(republishRefs(manifest(), { scope: "supported" }), [
    "main",
    "release/2.38",
    "release/2.39",
    "release/2.37",
    "release/2.34",
  ]);
});

test("unsupported is every line with tags that the support matrix leaves out", () => {
  assert.deepEqual(republishRefs(manifest(), { scope: "unsupported" }), ["release/2.35"]);
});

test("the scopes follow the manifest's support matrix, not a fixed list", () => {
  const moved = manifest({ 2.38: "mainline", 2.35: "security" });
  assert.deepEqual(republishRefs(moved, { scope: "unsupported" }), [
    "release/2.37",
    "release/2.34",
  ]);
  assert.ok(republishRefs(moved, { scope: "supported" }).includes("release/2.35"));
});

test("supported and unsupported add up to all, with nothing in both", () => {
  for (const tags of [false, true]) {
    const supported = republishRefs(manifest(), { scope: "supported", tags });
    const unsupported = republishRefs(manifest(), { scope: "unsupported", tags });
    assert.equal(supported.filter((ref) => unsupported.includes(ref)).length, 0);
    assert.deepEqual(
      [...supported, ...unsupported].toSorted(),
      republishRefs(manifest(), { tags }).toSorted(),
    );
  }
});

test("tags come only when asked, by their line's status, newest first", () => {
  assert.ok(!republishRefs(manifest()).some((ref) => ref.startsWith("v")));
  const tagsOf = (scope) =>
    republishRefs(manifest(), { scope, tags: true }).filter((ref) => ref.startsWith("v"));
  assert.deepEqual(tagsOf("all"), ["v2.38.3", "v2.37.7", "v2.35.12", "v2.34.15", "v2.20.1"]);
  assert.deepEqual(tagsOf("supported"), ["v2.38.3", "v2.37.7", "v2.34.15"]);
  assert.deepEqual(tagsOf("unsupported"), ["v2.35.12", "v2.20.1"]);
});

test("an unknown scope is refused", () => {
  assert.throws(() => republishRefs(manifest(), { scope: "everything" }), /scope must be one of/);
});
