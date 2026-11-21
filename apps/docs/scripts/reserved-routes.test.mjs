import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CODER_EXTRA_RESERVED_ROUTES } from "./code-server-source.mjs";
import {
  RESERVED_ROOT_FILES,
  RESERVED_ROUTES,
  RESERVED_STAGING_DIR,
  reservedAssetReason,
} from "@coder/docs-build";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const faviconDir = path.dirname(
  fileURLToPath(import.meta.resolve("@coder/docs-theme/assets/favicons/favicon-light.svg")),
);

// Every route directory the app generates, relative to app/, with dynamic
// segments dropped: `llms.mdx/[...slug]` is the staging directory `llms.mdx`.
function routeDirectories(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("[")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    found.push(rel, ...routeDirectories(dir, rel));
  }
  return found;
}

test("every directory the app generates is reserved", () => {
  const roots = routeDirectories(path.join(appDir, "app"));
  for (const route of roots) {
    const served = reservedAssetReason(route);
    const isFileRoute = /\.[a-z]+$/i.test(route);
    if (CODER_EXTRA_RESERVED_ROUTES.some((reserved) => route.split("/")[0] === reserved)) {
      assert.notEqual(reservedAssetReason(route, CODER_EXTRA_RESERVED_ROUTES), null, route);
    } else if (route === RESERVED_STAGING_DIR) assert.notEqual(served, null, route);
    else if (isFileRoute) assert.ok(RESERVED_ROOT_FILES.includes(route), route);
    else if (route === "api" || route === "error") continue;
    else assert.ok(RESERVED_ROUTES.includes(route), route);
  }
});

test("the favicon files the sync copies into public/ are reserved", () => {
  for (const file of readdirSync(faviconDir)) {
    assert.ok(RESERVED_ROOT_FILES.includes(file), file);
  }
});

test("the search index and the semantic index the build writes are reserved", () => {
  assert.ok(RESERVED_ROUTES.includes("api/search"));
  assert.ok(RESERVED_ROUTES.includes("api/search-semantic"));
  assert.ok(RESERVED_ROUTES.includes("_next"));
});
