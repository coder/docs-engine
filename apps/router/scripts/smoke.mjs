#!/usr/bin/env node
// Smoke-test a deployed router: /versions.json, the root, one versioned path,
// an unknown version, and a missing page (both the docs site's not-found
// page). Usage:
//   ROUTER_URL=https://coder-docs-router-....vercel.app \
//   ROUTER_BYPASS_SECRET=... \
//   ARCHIVE_PROTECTION_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs
// ROUTER_BYPASS_SECRET is the router project's own Protection Bypass secret,
// needed while the router sits behind Deployment Protection.
// ARCHIVE_PROTECTION_BYPASS_SECRET is optional: when set, it is the archive
// project's Protection Bypass secret, and proxied responses are checked to
// confirm it never reaches a reader.
const base = process.env.ROUTER_URL?.replace(/\/$/, "");
if (!base) throw new Error("ROUTER_URL is required");
const headers = process.env.ROUTER_BYPASS_SECRET
  ? { "x-vercel-protection-bypass": process.env.ROUTER_BYPASS_SECRET }
  : {};
const archiveBypassSecret = process.env.ARCHIVE_PROTECTION_BYPASS_SECRET;

let failures = 0;
function check(label, condition, detail = "") {
  console.log(`${condition ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures++;
}

function checkNoLeakedSecret(label, response) {
  const names = [...response.headers.keys()];
  check(
    `${label} has no x-middleware-* headers`,
    !names.some((name) => name.startsWith("x-middleware-")),
  );
  if (archiveBypassSecret) {
    const values = [...response.headers.values()];
    check(
      `${label} does not leak the archive bypass secret`,
      !values.includes(archiveBypassSecret),
    );
  } else {
    console.log(
      `skip ${label} archive bypass secret check (ARCHIVE_PROTECTION_BYPASS_SECRET not set)`,
    );
  }
}

const versions = await fetch(`${base}/versions.json`, { headers });
check("/versions.json is 200", versions.status === 200, String(versions.status));
check("cache-control", versions.headers.get("cache-control") === "public, max-age=60");
// Vercel may weaken the validator to `W/"..."` when it compresses the response
// (Node's fetch asks for gzip); the handler accepts weak tags on If-None-Match.
check("etag present", /^(W\/)?"[0-9a-f]{32}"$/.test(versions.headers.get("etag") ?? ""));
check("cors", versions.headers.get("access-control-allow-origin") === "*");
const document = await versions.json();
check("schemaVersion 1", document.schemaVersion === 1);
check("no deployment URLs leak", !JSON.stringify(document).includes("vercel.app"));

const root = await fetch(`${base}/`, { headers, redirect: "manual" });
check(
  "root is 200 html",
  root.status === 200 && (root.headers.get("content-type") ?? "").includes("text/html"),
  String(root.status),
);
checkNoLeakedSecret("root", root);

const other = document.lines.find((line) => !line.root);
if (other) {
  const versioned = await fetch(`${base}/@${other.id}/`, { headers, redirect: "manual" });
  check(`/@${other.id}/ is 200`, versioned.status === 200, String(versioned.status));
  checkNoLeakedSecret(`/@${other.id}/`, versioned);
  // The bare form must be served, not redirected: the proxy in front strips
  // trailing slashes, so a 308 here loops. This is the request that took the
  // site down on the first archive-backed publish.
  const bare = await fetch(`${base}/@${other.id}`, { headers, redirect: "manual" });
  check(`/@${other.id} (no slash) is 200`, bare.status === 200, String(bare.status));
  // The page is served by a route handler, not the middleware, so Vercel's CDN
  // keeps it per its s-maxage: the header is present, and a second request
  // within the minute is answered from the edge.
  const again = await fetch(`${base}/@${other.id}/`, { headers, redirect: "manual" });
  const cacheStates = [versioned, again].map((r) => r.headers.get("x-vercel-cache"));
  check(
    `/@${other.id}/ carries x-vercel-cache`,
    cacheStates.every((state) => state !== null),
    cacheStates.join(", "),
  );
  check(
    `/@${other.id}/ is served from the edge on repeat`,
    cacheStates[1] === "HIT" || cacheStates[1] === "STALE",
    cacheStates.join(" then "),
  );
  // The rule must survive the router's own edge for the one in front of it:
  // with Cache-Control alone Vercel consumes s-maxage, so CDN-Cache-Control
  // carries it downstream and keeps Cache-Control intact.
  check(
    `/@${other.id}/ keeps its cache rule for the edge in front`,
    (again.headers.get("cdn-cache-control") ?? "").includes("s-maxage=") &&
      (again.headers.get("cache-control") ?? "").includes("s-maxage="),
    `${again.headers.get("cache-control")} / ${again.headers.get("cdn-cache-control")}`,
  );
  const head = await fetch(`${base}/@${other.id}/`, { headers, method: "HEAD" });
  check(`HEAD /@${other.id}/ is 200`, head.status === 200, String(head.status));
  const posted = await fetch(`${base}/@${other.id}/`, { headers, method: "POST" });
  check(
    `POST /@${other.id}/ is 405 with Allow: GET, HEAD`,
    posted.status === 405 && posted.headers.get("allow") === "GET, HEAD",
    `${posted.status} ${posted.headers.get("allow")}`,
  );
} else {
  console.log("skip versioned path (only the mainline is published)");
}

// A miss is the docs site's own not-found page, served from the mainline's
// archive with status 404: the docs-shell markup, not the router's plain
// "Version not found" page, which appears only when no mainline is published.
const unknown = await fetch(`${base}/@0.0/`, { headers });
check("unknown version is 404", unknown.status === 404, String(unknown.status));
const unknownBody = await unknown.text();
check(
  "unknown version carries the docs-shell not-found page",
  unknownBody.includes("Page not found") && unknownBody.includes("data-not-found"),
  unknownBody.includes("Version not found") ? "router's plain 404" : "no not-found markup",
);
check(
  "unknown version 404 keeps the page cache rule",
  (unknown.headers.get("cdn-cache-control") ?? "").includes("s-maxage="),
  String(unknown.headers.get("cdn-cache-control")),
);
checkNoLeakedSecret("unknown version", unknown);
const missingPage = await fetch(`${base}/this-page-does-not-exist/`, { headers });
check("a missing mainline page is 404", missingPage.status === 404, String(missingPage.status));
check(
  "a missing mainline page carries the docs-shell not-found page",
  (await missingPage.text()).includes("data-not-found"),
);

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exitCode = 1;
}
