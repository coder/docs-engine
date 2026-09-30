#!/usr/bin/env node
// Smoke-test a deployed router: /versions.json, the root, one versioned path,
// the v/@v version URL forms, beta's old @<id> forms, an unknown version, and
// a missing page (both the docs site's not-found page). Usage:
//   ROUTER_URL=https://coder-docs-router-....vercel.app \
//   ROUTER_BYPASS_SECRET=... [ROUTER_OLD_FORMS=served|retired] \
//   node apps/router/scripts/smoke.mjs
// ROUTER_BYPASS_SECRET is the router project's own Protection Bypass secret,
// needed while the router sits behind Deployment Protection. ROUTER_OLD_FORMS
// says whether @2.38 and @2.38.1 should still serve (some entry is not yet
// republished) or be not-found (every entry is); unset skips that check.
// Needs the packages built (`pnpm turbo run build --filter='./packages/*'`).
import { versionSegment } from "@coder/docs-manifest/version-segment";

const base = process.env.ROUTER_URL?.replace(/\/$/, "");
if (!base) throw new Error("ROUTER_URL is required");
const headers = process.env.ROUTER_BYPASS_SECRET
  ? { "x-vercel-protection-bypass": process.env.ROUTER_BYPASS_SECRET }
  : {};

let failures = 0;
function check(label, condition, detail = "") {
  console.log(`${condition ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures++;
}

function checkNoMiddlewareHeaders(label, response) {
  const names = [...response.headers.keys()];
  check(
    `${label} has no x-middleware-* headers`,
    !names.some((name) => name.startsWith("x-middleware-")),
  );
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
checkNoMiddlewareHeaders("root", root);

const other = document.lines.find((line) => !line.root);
if (other) {
  const segment = versionSegment(other.id);
  const versioned = await fetch(`${base}/${segment}/`, { headers, redirect: "manual" });
  check(`/${segment}/ is 200`, versioned.status === 200, String(versioned.status));
  checkNoMiddlewareHeaders(`/${segment}/`, versioned);
  // The bare form must be served, not redirected: the proxy in front strips
  // trailing slashes, so a 308 here loops. This is the request that took the
  // site down on the first archive-backed publish.
  const bare = await fetch(`${base}/${segment}`, { headers, redirect: "manual" });
  check(`/${segment} (no slash) is 200`, bare.status === 200, String(bare.status));
  // The page is served by a route handler, so Vercel's CDN keeps it per its
  // s-maxage: the header is present, and a second request
  // within the minute is answered from the edge.
  const again = await fetch(`${base}/${segment}/`, { headers, redirect: "manual" });
  const cacheStates = [versioned, again].map((r) => r.headers.get("x-vercel-cache"));
  check(
    `/${segment}/ carries x-vercel-cache`,
    cacheStates.every((state) => state !== null),
    cacheStates.join(", "),
  );
  check(
    `/${segment}/ is served from the edge on repeat`,
    cacheStates[1] === "HIT" || cacheStates[1] === "STALE",
    cacheStates.join(" then "),
  );
  // The rule must survive the router's own edge for the one in front of it:
  // with Cache-Control alone Vercel consumes s-maxage, so CDN-Cache-Control
  // carries it downstream and keeps Cache-Control intact.
  check(
    `/${segment}/ keeps its cache rule for the edge in front`,
    (again.headers.get("cdn-cache-control") ?? "").includes("s-maxage=") &&
      (again.headers.get("cache-control") ?? "").includes("s-maxage="),
    `${again.headers.get("cache-control")} / ${again.headers.get("cdn-cache-control")}`,
  );
  const head = await fetch(`${base}/${segment}/`, { headers, method: "HEAD" });
  check(`HEAD /${segment}/ is 200`, head.status === 200, String(head.status));
  const posted = await fetch(`${base}/${segment}/`, { headers, method: "POST" });
  check(
    `POST /${segment}/ is 405 with Allow: GET, HEAD`,
    posted.status === 405 && posted.headers.get("allow") === "GET, HEAD",
    `${posted.status} ${posted.headers.get("allow")}`,
  );
} else {
  console.log("skip versioned path (only the mainline is published)");
}

// The version URL forms the classic site uses: v<line>, @v<tag>, and @main
// serve, and so does the mainline at v<mainline>, with no redirect.
const mainlineLine = document.lines.find((line) => line.root);
const tag = document.tags?.[0];
const canonical = [
  ...(mainlineLine ? [`/${versionSegment(mainlineLine.id)}/`] : []),
  ...(other ? [`/${versionSegment(other.id)}`] : []),
  ...(tag ? [`/${versionSegment(tag.id)}/`] : []),
  ...(document.development ? [`/${versionSegment(document.development.id)}/`] : []),
];
for (const path of canonical) {
  const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
  check(`${path} is 200`, response.status === 200, String(response.status));
}
for (const path of ["/v0.0/", "/@v0.0.0/"]) {
  const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
  check(`${path} (unknown version) is 404`, response.status === 404, String(response.status));
}

// Beta's old forms, built by hand because no build emits them any more.
const oldForms = process.env.ROUTER_OLD_FORMS;
if (oldForms === "served" || oldForms === "retired") {
  const expected = oldForms === "served" ? 200 : 404;
  const paths = [...(other ? [`/@${other.id}/`] : []), ...(tag ? [`/@${tag.id}/`] : [])];
  for (const path of paths) {
    const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
    check(
      `${path} (old form, ${oldForms}) is ${expected} with no redirect`,
      response.status === expected && !response.headers.has("location"),
      String(response.status),
    );
  }
} else if (oldForms !== undefined) {
  check("ROUTER_OLD_FORMS is served or retired", false, oldForms);
}

// A miss is the docs site's own not-found page, served from the mainline's
// archive with status 404: the docs-shell markup, not the router's plain
// "Version not found" page, which appears only when no mainline is published.
const unknown = await fetch(`${base}/v0.0/`, { headers });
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
checkNoMiddlewareHeaders("unknown version", unknown);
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
