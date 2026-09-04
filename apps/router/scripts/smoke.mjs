#!/usr/bin/env node
// Smoke-test a deployed router: /versions.json, the root, one versioned path,
// and an unknown version. Usage:
//   ROUTER_URL=https://coder-docs-router-....vercel.app \
//   ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs
// ROUTER_BYPASS_SECRET is the router project's own Protection Bypass secret,
// needed while the router sits behind Deployment Protection.
const base = process.env.ROUTER_URL?.replace(/\/$/, "");
if (!base) throw new Error("ROUTER_URL is required");
const headers = process.env.ROUTER_BYPASS_SECRET ? { "x-vercel-protection-bypass": process.env.ROUTER_BYPASS_SECRET } : {};

let failures = 0;
function check(label, condition, detail = "") {
  console.log(`${condition ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures++;
}

const versions = await fetch(`${base}/versions.json`, { headers });
check("/versions.json is 200", versions.status === 200, String(versions.status));
check("cache-control", versions.headers.get("cache-control") === "public, max-age=60");
check("etag present", /^"[0-9a-f]{32}"$/.test(versions.headers.get("etag") ?? ""));
check("cors", versions.headers.get("access-control-allow-origin") === "*");
const document = await versions.json();
check("schemaVersion 1", document.schemaVersion === 1);
check("no deployment URLs leak", !JSON.stringify(document).includes("vercel.app"));

const root = await fetch(`${base}/`, { headers, redirect: "manual" });
check("root is 200 html", root.status === 200 && (root.headers.get("content-type") ?? "").includes("text/html"), String(root.status));

const other = document.lines.find((line) => !line.root);
if (other) {
  const versioned = await fetch(`${base}/@${other.id}/`, { headers, redirect: "manual" });
  check(`/@${other.id}/ is 200`, versioned.status === 200, String(versioned.status));
} else {
  console.log("skip versioned path (only the mainline is published)");
}

const unknown = await fetch(`${base}/@0.0/`, { headers });
check("unknown version is 404", unknown.status === 404, String(unknown.status));

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exitCode = 1;
}
