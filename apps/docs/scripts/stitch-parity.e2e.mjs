// Stitch parity: the per-version build must produce the same site
// as one monolithic `next build`. Every page and asset path must match (chunk
// names under _next/ differ per pass by design), the latest version's root
// files must be present once, public/ must land, and the version switcher
// must still resolve same-page targets across versions from the slug
// manifest. Builds the offline fixture twice (about half a minute on the
// fixture), so it runs through `pnpm test:e2e`, never the default `test`
// glob.
// This guard runs against the three-ref offline fixture; the six-version
// production corpus is verified by hand and reported in the PR.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");

// DOCS_REPO unset selects the three-ref fixture list in lib/versions.ts. The
// keys are filtered out rather than deleted: Biome's noDelete rule, and no
// undefined values reach the child environment.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key !== "DOCS_REPO" && key !== "DOCS_ROOT"),
);

function run(file, args) {
  execFileSync(file, args, { cwd: appDir, env, stdio: "inherit" });
}

async function listFiles(root, rel = "") {
  const entries = await readdir(path.join(root, rel), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryRel = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(root, entryRel)));
    else files.push(entryRel);
  }
  return files;
}

// Build ids and chunk hashes are per build, so _next/ is excluded from parity.
const comparable = (files) => files.filter((file) => !file.startsWith("_next/")).sort();

test(
  "the stitched per-version build matches the monolithic export",
  { timeout: 10 * 60_000 },
  async () => {
    run("pnpm", ["sync"]);

    await rm(path.join(appDir, ".next"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    run(path.join(appDir, "node_modules", ".bin", "next"), ["build"]);
    const monolithic = comparable(await listFiles(outDir));

    run(process.execPath, ["--import", "tsx", path.join(appDir, "scripts", "build-versions.mjs")]);
    const stitchedFiles = await listFiles(outDir);
    const stitched = comparable(stitchedFiles);

    assert.deepEqual(stitched, monolithic);
    assert.ok(stitched.includes("index.html"), "the latest version serves the root");
    assert.ok(stitched.includes("404.html"));
    assert.ok(stitched.includes(path.join("@0.1", "admin", "index.html")));
    assert.ok(stitched.includes(path.join("images", "logo.svg")), "public/ is copied once");

    // From v0.1's admin page the switcher must point at the same page in
    // v0.2 (root-served) and main. Neither collection was compiled in the
    // v0.1 pass, so only the slug manifest can answer this; without it both
    // would degrade to the versions' home pages ("/" and "/@main"). The
    // switcher is a popover, so its anchors are not in the exported DOM: the
    // resolved options travel as props in the RSC flight data embedded in
    // the page, JSON with escaped quotes. Only the switcher can produce these
    // two hrefs here; the page's own links all start with /@0.1/.
    const admin = await readFile(path.join(outDir, "@0.1", "admin", "index.html"), "utf8");
    const flight = admin.replace(/\\"/g, '"');
    assert.ok(flight.includes('"href":"/admin"'), "same-page target in v0.2 (root-served)");
    assert.ok(flight.includes('"href":"/@main/admin"'), "same-page target in main");

    // Every /_next/static/... reference in the stitched HTML must resolve to
    // a real file in out/: unionInto's byte-identity check keeps a same-named
    // chunk from silently diverging across passes, but only walking the
    // actual references catches a chunk one pass emits and no stage's
    // union ever carries into out/ at all. The same pass also captures
    // admin/users/index.html (the annotation-contract fixture) and asserts
    // no page anywhere in the export still carries a raw `data-cond`/
    // `data-feature` marker, so this one walk covers both checks instead of
    // re-reading every exported HTML file a second time.
    const stitchedPaths = new Set(stitchedFiles.map((file) => file.split(path.sep).join("/")));
    const usersHtmlRel = path.join("admin", "users", "index.html");
    const archivedUsersHtmlRel = path.join("@0.1", "admin", "users", "index.html");
    const adminHtmlRel = path.join("admin", "index.html");
    const archivedAdminHtmlRel = path.join("@0.1", "admin", "index.html");
    const captured = new Map();
    const capture = new Set([
      usersHtmlRel,
      archivedUsersHtmlRel,
      adminHtmlRel,
      archivedAdminHtmlRel,
    ]);
    const missing = [];
    let referenceCount = 0;
    for (const file of stitchedFiles.filter((f) => f.endsWith(".html"))) {
      const raw = await readFile(path.join(outDir, file), "utf8");
      assert.doesNotMatch(raw, /data-(cond|feature)=/, `${file} still carries a raw marker`);
      if (capture.has(file)) captured.set(file, raw);
      const html = raw.replace(/\\"/g, '"');
      for (const match of html.matchAll(/\/_next\/static\/[^"'\s)]+/g)) {
        referenceCount++;
        const referenced = match[0].slice(1);
        if (!stitchedPaths.has(referenced)) missing.push(`${file}: ${match[0]}`);
      }
    }
    assert.deepEqual(missing, []);
    assert.ok(referenceCount > 0, "the stitched pages reference _next/static assets");

    // The banner's sticky-offset fix (--fd-banner-height, set from
    // @coder/docs-theme's stylesheet rather than an inline style the CSP
    // forbids) must survive into the built CSS, not just the source package.
    const cssFiles = stitchedFiles.filter(
      (file) => file.startsWith(path.join("_next", "static")) && file.endsWith(".css"),
    );
    let bannerHeightRuleFound = false;
    for (const file of cssFiles) {
      const css = await readFile(path.join(outDir, file), "utf8");
      if (css.includes("--fd-banner-height")) {
        bannerHeightRuleFound = true;
        break;
      }
    }
    assert.ok(bannerHeightRuleFound, "the built CSS still sets --fd-banner-height");

    // Every non-latest pass emits an EMPTY api/search (its latestSource
    // collection is empty); the shipped index is the latest pass's only
    // because latest is stitched last. Pin that, so a reordering cannot
    // silently ship an empty index.
    const searchIndex = await readFile(path.join(outDir, "api", "search"), "utf8");
    assert.ok(searchIndex.length > 0, "the stitched search index is not empty");
    assert.ok(
      searchIndex.includes("admin"),
      "the stitched search index is the latest version's, not an empty pass's",
    );

    // Annotation contract: premium and experimental fixture bodies ship on the
    // public surface, labelled (the raw-marker sweep above already confirmed
    // no page in the export still carries a `data-cond`/`data-feature`
    // attribute).
    const usersHtml = captured.get(usersHtmlRel);
    assert.ok(usersHtml, "admin/users/index.html was in the stitched export");
    assert.match(usersHtml, /Premium-gated body/);
    assert.match(usersHtml, /data-annotation="premium"/);
    assert.match(usersHtml, /needs a <strong>Premium<\/strong> license/);
    assert.match(usersHtml, /Experimental: Fixture Flag/);
    assert.match(usersHtml, /Experimental body/);

    // Version prefix on the two links the ENGINE injects. Every corpus link is
    // prefixed at sync time, but these two are added afterwards by the compile
    // step, so only `linkPrefix` (source.config.ts, from the same
    // `versionBaseUrl` the sync uses) can carry the version into them. The
    // latest version serves at the root and must stay unprefixed; v0.1 must
    // point inside /@0.1 or an archived reader silently lands on the mainline
    // feature-stages / licensing page. admin/index.html is the fixture page
    // that sets no `premium_callout`, so it renders the default callout copy
    // and the licensing link inside it. The licensing link is Markdown and
    // renders through the MDX `a` component, so Next appends the export's
    // trailing slash; the feature-stages link is a plain anchor inside
    // ExperimentalNote and keeps its href verbatim.
    const archivedUsersHtml = captured.get(archivedUsersHtmlRel);
    assert.ok(archivedUsersHtml, "@0.1/admin/users/index.html was in the stitched export");
    assert.match(archivedUsersHtml, /href="\/@0\.1\/install\/releases\/feature-stages\/?"/);
    assert.doesNotMatch(archivedUsersHtml, /href="\/install\/releases\/feature-stages\/?"/);
    assert.match(usersHtml, /href="\/install\/releases\/feature-stages\/?"/);

    const adminHtml = captured.get(adminHtmlRel);
    const archivedAdminHtml = captured.get(archivedAdminHtmlRel);
    assert.ok(adminHtml, "admin/index.html was in the stitched export");
    assert.ok(archivedAdminHtml, "@0.1/admin/index.html was in the stitched export");
    assert.match(adminHtml, /href="\/admin\/licensing\/?"/);
    assert.match(archivedAdminHtml, /href="\/@0\.1\/admin\/licensing\/?"/);
    assert.doesNotMatch(archivedAdminHtml, /href="\/admin\/licensing\/?"/);

    // The banner is runtime-fed: the built page carries its mount and none of
    // its text, so a page opened without /versions.json shows nothing. Both
    // the root and the archived pass must hold this, not just the root.
    assert.match(adminHtml, /data-top-banner=""/);
    assert.doesNotMatch(adminHtml, /Switch to the current documentation/);
    assert.match(archivedAdminHtml, /data-top-banner=""/);
    assert.doesNotMatch(archivedAdminHtml, /Switch to the current documentation/);
  },
);
