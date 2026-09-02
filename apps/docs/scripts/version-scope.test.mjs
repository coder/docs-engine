import assert from "node:assert/strict";
import { test } from "node:test";
import { scopeVersionsForEnv } from "./version-scope.mjs";

const fourVersions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
  { id: "2.35", label: "v2.35", ref: "v2.35.7", channel: "security" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

// DOCS-856: a preview is for reviewing the app, not for publishing every
// historical release, so it should build only the latest version and main.
test("scopeVersionsForEnv keeps only the latest and development versions on preview", () => {
  const scoped = scopeVersionsForEnv(fourVersions, { VERCEL_ENV: "preview" });
  assert.deepEqual(
    scoped.map((version) => version.id),
    ["2.37", "main"],
  );
});

test("scopeVersionsForEnv returns the input unchanged outside preview", () => {
  assert.deepEqual(scopeVersionsForEnv(fourVersions, { VERCEL_ENV: "production" }), fourVersions);
  assert.deepEqual(scopeVersionsForEnv(fourVersions, {}), fourVersions);
});

test("scopeVersionsForEnv on preview yields only the latest version when none is development", () => {
  const noDevelopment = fourVersions.filter((version) => version.channel !== "development");
  const scoped = scopeVersionsForEnv(noDevelopment, { VERCEL_ENV: "preview" });
  assert.deepEqual(
    scoped.map((version) => version.id),
    ["2.37"],
  );
});
