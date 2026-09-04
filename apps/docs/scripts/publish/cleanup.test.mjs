import assert from "node:assert/strict";
import { test } from "node:test";
import { planCleanup, referencedPrefixes } from "./cleanup.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-09-20T00:00:00Z");
const store = "https://abc123.private.blob.vercel-storage.com";

test("referenced prefixes come from every item's deployment", () => {
  const refs = referencedPrefixes({
    "line_2-36": { id: "2.36", label: "v2.36", ref: "release/2.36", sha: "a".repeat(40), deployment: `${store}/versions/2.36/${"a".repeat(40)}`, publishedAt: "2026-09-01T00:00:00Z" },
    "tag_2-36-4": { id: "2.36.4", line: "2.36", ref: "v2.36.4", sha: "b".repeat(40), deployment: `${store}/versions/2.36.4/${"b".repeat(40)}`, publishedAt: "2026-09-01T00:00:00Z" },
    mainline: "2.36",
  });
  assert.deepEqual([...refs].sort(), [`versions/2.36.4/${"b".repeat(40)}`, `versions/2.36/${"a".repeat(40)}`]);
});

test("only unreferenced prefixes older than the grace period are deleted", () => {
  const referenced = new Set([`versions/2.36/${"a".repeat(40)}`]);
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 30 * day) },
    { prefix: `versions/2.36/${"c".repeat(40)}`, uploadedAt: new Date(now.getTime() - 8 * day) },
    { prefix: `versions/2.36/${"d".repeat(40)}`, uploadedAt: new Date(now.getTime() - 2 * day) },
    { prefix: `versions/2.36.4/${"b".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
  ];
  assert.deepEqual(planCleanup({ prefixes, referenced, now, graceMs: 7 * day }), [`versions/2.36/${"c".repeat(40)}`]);
});

test("a tag prefix is never deleted even when unreferenced", () => {
  const prefixes = [{ prefix: `versions/2.36.4/${"b".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) }];
  assert.deepEqual(planCleanup({ prefixes, referenced: new Set(), now, graceMs: 0 }), []);
});
