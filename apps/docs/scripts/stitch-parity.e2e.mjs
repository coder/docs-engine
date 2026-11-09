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
import { relocateMarkdownTwins } from "./archive-layout-helpers.mjs";
import {
  documentOf,
  flightText,
  linksTo,
  pageShellTags,
  sameHref,
  urlAttributes,
} from "./html-dom.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");

// DOCS_REPO unset selects the three-ref fixture list in lib/versions.ts. The
// keys are filtered out rather than deleted, so no undefined values reach the
// child environment.
// DOCS_SOURCE_REPO is what the publisher sets, so each page records its
// `source_url` and carries the edit link asserted below.
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key !== "DOCS_REPO" && key !== "DOCS_ROOT"),
  ),
  DOCS_SOURCE_REPO: "https://github.com/coder/coder",
};
// The builds run the way Vercel runs them: its image sets VERCEL and
// NEXT_DEPLOYMENT_ID, and a build that lets the latter reach Next ships
// navigation payloads without a build id, so every click in the browser
// becomes a full page load. The payload assertion below only means something
// when both are present. Only the builds get them: the sync refuses to deploy
// the fixture corpus when it believes it is running on Vercel.
// The card-image generator and the public site URL stand in for coder.com's,
// so the exported pages carry the Open Graph and Twitter tags asserted below.
// The main-site URL is what the publisher sets, so the footer's link back to
// it is asserted as it ships.
const vercelBuildEnv = {
  ...env,
  VERCEL: "1",
  NEXT_DEPLOYMENT_ID: "dpl_e2e_fixture",
  DOCS_OG_IMAGE_ENDPOINT: "https://example.test/og",
  DOCS_SITE_URL: "https://example.test/beta-docs",
  DOCS_HOME_URL: "https://coder.com/",
};

function run(file, args, runEnv = env) {
  execFileSync(file, args, { cwd: appDir, env: runEnv, stdio: "inherit" });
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
const comparable = (files) => files.filter((file) => !file.startsWith("_next/")).toSorted();

// Every /_next/static/ URL a page names, in its attributes or its inline scripts and styles.
const staticReferences = (doc, inline) => [
  ...urlAttributes(doc).filter((url) => url.startsWith("/_next/static/")),
  ...[...doc.querySelectorAll("[srcset], [imagesrcset]")]
    .flatMap((el) => (el.getAttribute("srcset") ?? el.getAttribute("imagesrcset")).split(","))
    .map((entry) => entry.trim().split(/\s+/)[0])
    .filter((url) => url.startsWith("/_next/static/")),
  ...[inline, ...[...doc.querySelectorAll("style")].map((style) => style.textContent)]
    .flatMap((text) => [...text.matchAll(/\/_next\/static\/[^"'\s)]+/g)])
    .map((match) => match[0]),
];

const titlePills = (doc) => doc.querySelector('[data-state-pills="title"]');

const sidebarItem = (doc, href) =>
  [...doc.querySelectorAll("#nd-sidebar a")].find((a) => sameHref(a, href));

test(
  "the stitched per-version build matches the monolithic export",
  { timeout: 10 * 60_000 },
  async () => {
    run("pnpm", ["sync"]);

    await rm(path.join(appDir, ".next"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    run(path.join(appDir, "node_modules", ".bin", "next"), ["build"], vercelBuildEnv);
    // The monolithic build is this comparison and nothing else — the app's
    // own `build` is the stitch — so it gets the twin relocation here, the
    // step every shipped build mode ends with. Without it the two exports
    // would differ by the whole plain-text channel.
    await relocateMarkdownTwins(outDir);
    const monolithic = comparable(await listFiles(outDir));

    run(
      process.execPath,
      ["--import", "tsx", path.join(appDir, "scripts", "build-versions.mjs")],
      vercelBuildEnv,
    );
    const stitchedFiles = await listFiles(outDir);
    const stitched = comparable(stitchedFiles);

    assert.deepEqual(stitched, monolithic);
    assert.ok(stitched.includes("index.html"), "the latest version serves the root");
    assert.ok(stitched.includes("404.html"));
    // The 404 is the docs site's own not-found page, rendered inside the
    // docs shell of the version that shipped it (the latest, stitched last):
    // the heading, coder.com's 404 artwork from public/brand/, the sidebar,
    // and a way home. The router serves this same object for every miss in
    // the archive, so what it carries is what a reader sees.
    const notFound = await readFile(path.join(outDir, "404.html"), "utf8");
    const notFoundDoc = documentOf(notFound);
    assert.deepEqual(
      [...notFoundDoc.querySelectorAll("h1")].map((h1) => h1.textContent),
      ["Page not found"],
      "the not-found heading",
    );
    assert.ok(notFoundDoc.querySelector('img[src="/brand/404-bg.webp"]'), "the 404 artwork");
    assert.ok(stitched.includes(path.join("brand", "404-bg.webp")), "the artwork ships");
    assert.equal(notFoundDoc.title, "Page not found | Coder Docs");
    assert.ok(linksTo(notFoundDoc, "/admin"), "the mainline's sidebar is in the 404 page");
    assert.ok(
      [...notFoundDoc.querySelectorAll('a[href="/"]')].some(
        (a) => a.textContent === "Go to the docs home",
      ),
      "the way home",
    );
    assert.equal(
      await readFile(path.join(outDir, "_not-found", "index.html"), "utf8"),
      notFound,
      "_not-found/index.html is the same page as 404.html",
    );
    assert.ok(stitched.includes(path.join("v0.1", "admin", "index.html")));
    assert.ok(stitched.includes(path.join("images", "logo.svg")), "public/ is copied once");
    // Each version's images ship under its own prefix, so an archived page
    // never loads the mainline's copy of an image (or a 404 for one the
    // mainline dropped).
    assert.ok(
      stitched.includes(path.join("v0.1", "images", "logo.svg")),
      "v0.1's images are under v0.1/",
    );
    assert.ok(
      stitched.includes(path.join("@main", "images", "logo.svg")),
      "main's images are under @main/",
    );
    // Videos ride along with images: the corpus embeds screencasts as raw
    // <video><source src="../images/x.mp4?raw=true">, so the file must be
    // copied and the reference rewritten to its served path with GitHub's
    // query dropped, or the player points at nothing.
    assert.ok(stitched.includes(path.join("images", "demo.mp4")), "a corpus video is copied");

    // From v0.1's admin page the switcher must point at the same page in
    // v0.2 (root-served) and main. Neither collection was compiled in the
    // v0.1 pass, so only the slug manifest can answer this; without it both
    // would degrade to the versions' home pages ("/" and "/@main"). The
    // switcher is a popover, so its anchors are not in the exported DOM: the
    // resolved options travel as props in the RSC flight data embedded in
    // the page, JSON with escaped quotes. Only the switcher can produce these
    // two hrefs here; the page's own links all start with /v0.1/.
    const flight = flightText(
      documentOf(await readFile(path.join(outDir, "v0.1", "admin", "index.html"), "utf8")),
    );
    assert.ok(flight.includes('"href":"/admin"'), "same-page target in v0.2 (root-served)");
    assert.ok(flight.includes('"href":"/@main/admin"'), "same-page target in main");

    // Every heading gets its "On this page" entry, the trailing "Next steps"
    // one included. Fumadocs draws the TOC highlight as one path through
    // every rendered entry's measured box, so an entry that is rendered but
    // hidden with CSS measures as a zero-height box at the top of the list
    // and the path doubles back, drawing a second line beside the list. The
    // supported way to drop an entry is the `[!toc]` heading marker, which
    // keeps it out of the data; nothing may hide a rendered entry.
    const users = documentOf(
      await readFile(path.join(outDir, "admin", "users", "index.html"), "utf8"),
    );
    const tocEntry = (doc, id) => doc.querySelector(`#nd-toc a[href="#${id}"]`);
    assert.equal(
      users.querySelector("h2#next-steps")?.textContent,
      "Next steps",
      "the heading renders in the body",
    );
    assert.ok(
      users.querySelector('h2#next-steps + a[data-heading-anchor][href="#next-steps"]'),
      "the heading has its # section link",
    );
    assert.ok(
      tocEntry(users, "next-steps"),
      "the Next steps heading has its TOC entry like any other heading",
    );
    // "Edit on GitHub" at the end of the article opens the page's own source
    // file, as the sync recorded it in the page's frontmatter, for the
    // root-served line and an archived one alike; the ref holds a slash.
    for (const [id, served] of [
      ["0.2", ["admin", "users"]],
      ["0.1", ["v0.1", "admin", "users"]],
    ]) {
      const synced = await readFile(path.join(appDir, "content", id, "admin", "users.md"), "utf8");
      const sourceUrl = synced.match(/^source_url: "([^"]+)"$/m)?.[1];
      assert.equal(
        sourceUrl,
        `https://github.com/coder/coder/blob/release/${id}/docs/admin/users.md`,
        `v${id} records its source file`,
      );
      const page = documentOf(await readFile(path.join(outDir, ...served, "index.html"), "utf8"));
      const edits = [...page.querySelectorAll("a")].filter((a) =>
        a.textContent?.includes("Edit on GitHub"),
      );
      assert.equal(edits.length, 1, `v${id}'s page carries the Edit on GitHub link`);
      const [edit] = edits;
      assert.equal(edit.getAttribute("href"), sourceUrl, "the edit link opens source_url");
      assert.equal(edit.getAttribute("target"), "_blank");
      const heading = page.getElementById("next-steps");
      assert.ok(
        heading && heading.compareDocumentPosition(edit) & heading.DOCUMENT_POSITION_FOLLOWING,
        "the link follows the article body",
      );
    }
    // ...down to h3. The list stops there unless the page's `toc_depth`
    // frontmatter raises the cap: `DocsArticle` filters the TOC data before
    // `DocsPage` renders it (nothing is hidden with CSS, per the note above),
    // so the h4 keeps its id in the body and a deep link to it still lands,
    // but neither the rendered lists nor the TOC data behind them (one prop,
    // in the RSC flight data) carries an entry for it.
    assert.ok(tocEntry(users, "built-in-roles"), "an h3 has its entry");
    assert.equal(
      users.getElementById("role-precedence")?.tagName,
      "H4",
      "the h4 renders in the body with its id",
    );
    assert.equal(tocEntry(users, "role-precedence"), null, "an h4 has no TOC entry by default");
    assert.ok(
      !flightText(users).includes('"url":"#role-precedence"'),
      "the h4 is absent from the TOC data too, not only from the rendered list",
    );
    const reference = documentOf(
      await readFile(path.join(outDir, "admin", "reference", "index.html"), "utf8"),
    );
    assert.ok(tocEntry(reference, "access-url"), "toc_depth: 4 admits the page's h4");
    assert.equal(
      reference.getElementById("legacy-access-url")?.tagName,
      "H5",
      "the h5 renders in the body",
    );
    assert.equal(
      tocEntry(reference, "legacy-access-url"),
      null,
      "the raised cap is still a cap: the h5 stays out",
    );
    // On small screens the TOC is a plain list under the title, not
    // fumadocs' sticky popover (which covered the text and showed the
    // current heading in place of a label). The list is in the static
    // markup, open for a short page, labelled like the sidebar TOC, and the
    // popover's trigger is nowhere in the page.
    const inlineToc = users.querySelector("details[data-inline-toc]");
    assert.ok(inlineToc?.open, "the inline TOC opens under the title");
    assert.match(inlineToc.querySelector(":scope > summary")?.textContent ?? "", /^On this page/);
    assert.ok(
      inlineToc.querySelector('a[href="#next-steps"]'),
      "the inline TOC lists the page's headings",
    );
    assert.equal(
      inlineToc.querySelector('a[href="#role-precedence"]'),
      null,
      "the inline TOC reads the same depth-filtered data as the sidebar list",
    );
    assert.equal(users.querySelector("[data-toc-popover]"), null, "the sticky TOC popover is gone");
    const video = users.querySelector("video");
    assert.ok(
      video?.querySelector('source[src="/images/demo.mp4"][type="video/mp4"]'),
      "the video source is rewritten to its served path",
    );
    assert.ok(
      !urlAttributes(users).some((url) => url.includes("raw=true")),
      "GitHub's ?raw=true query is dropped",
    );
    // The raw-HTML boolean attributes must reach the static markup through
    // the whole pipeline (sanitizer, MDX components, static render): browsers
    // autoplay only a muted video, and React did not serialise `muted` in
    // older server renderers. Autoplay itself starts after mount, and only
    // when motion is not reduced, so the static markup must not carry it.
    for (const attr of ["muted", "playsinline", "loop", "controls"]) {
      assert.equal(video.getAttribute(attr), "", `<video> keeps ${attr}`);
    }
    assert.equal(video.hasAttribute("autoplay"), false, "<video> leaves autoplay to the client");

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

    // The plain-text channel: each version's llms.txt and its per-page
    // markdown twins come from that version's own build pass, so this is the
    // one check that the stitch did not overlay a real index with an empty
    // pass's (the root files are emitted by every pass, and `latest` is
    // stitched last).
    assert.ok(stitched.includes("llms.txt"), "the root llms.txt");
    assert.ok(stitched.includes("llms-full.txt"), "the root llms-full.txt");
    assert.ok(stitched.includes(path.join("v0.1", "llms.txt")), "v0.1's llms.txt");
    // Nothing under the ROOT version's own `v<id>` alias: its pages are laid
    // out at the root, so a file there would sit beside page URLs that 404.
    // The routes emit those copies to satisfy `output: "export"`; the stitch
    // drops them, the same invariant the single-version e2e pins for the
    // publisher's archive.
    assert.deepEqual(
      [...stitchedPaths].filter((file) => file.startsWith("v0.2/")),
      [],
      "the root version's own prefix carries nothing",
    );
    const rootIndex = await readFile(path.join(outDir, "llms.txt"), "utf8");
    assert.match(
      rootIndex,
      /^# Coder documentation \(v0\.2\)$/m,
      "the root index is the latest version's",
    );
    const archivedIndex = await readFile(path.join(outDir, "v0.1", "llms.txt"), "utf8");
    assert.match(
      archivedIndex,
      /^# Coder documentation \(v0\.1\)$/m,
      "the archived index is v0.1's own",
    );
    // Every page the root index links to must exist in the export: these are
    // the URLs a reader or a crawler follows out of llms.txt.
    for (const link of rootIndex.matchAll(/^- \[[^\]]+]\(([^)]+)\)/gm)) {
      const url = link[1];
      const file = url === "/" ? "index.html" : path.join(...url.slice(1).split("/"), "index.html");
      assert.ok(stitchedPaths.has(file.split(path.sep).join("/")), `${url} -> ${file} exists`);
    }
    // Every twin is served at its page's own URL, with `.md` in place of the
    // trailing slash, and nothing is left under the staging directory the
    // routes generate into.
    assert.ok(stitched.includes("index.md"), "the root version's own twin");
    assert.ok(stitched.includes(path.join("admin", "users.md")), "a root-version page's twin");
    assert.ok(stitched.includes(path.join("v0.1", "index.md")), "v0.1's root twin");
    assert.deepEqual(
      [...stitchedPaths].filter((file) => file.split("/").includes("llms.mdx")),
      [],
      "no staging directory survives the build",
    );
    // The twin is the page's own text, not the page shell.
    const twin = await readFile(path.join(outDir, "v0.1", "admin", "users.md"), "utf8");
    assert.match(twin, /^# Managing users$/m, "the twin opens with the page title");
    assert.match(twin, /Premium-gated body/, "the twin carries the page's text");
    assert.deepEqual(pageShellTags(twin), [], "the twin carries no page shell");
    assert.equal(
      documentOf(twin).querySelector("[data-cond], [data-feature]"),
      null,
      "the twin carries no raw annotation marker",
    );
    // Every path in the plain-text channel must be reachable through the
    // /beta-docs rewrite in vercel.json, whose allowlist the twins' `.md`
    // names have to stay inside. (Next's own `__next.$oc$...` RSC payloads
    // already fall outside it; that predates this channel and is not what
    // this asserts.)
    const allowed = /^[A-Za-z0-9@._/-]*$/;
    const plainText = [...stitchedPaths].filter(
      (file) => file.endsWith(".md") || /(^|\/)llms(-full)?\.txt$/.test(file),
    );
    assert.ok(plainText.length > 0, "the export carries the plain-text channel");
    for (const file of plainText) {
      assert.match(file, allowed, `${file} matches the /beta-docs rewrite allowlist`);
    }
    const usersHtmlRel = path.join("admin", "users", "index.html");
    const archivedUsersHtmlRel = path.join("v0.1", "admin", "users", "index.html");
    const adminHtmlRel = path.join("admin", "index.html");
    const archivedAdminHtmlRel = path.join("v0.1", "admin", "index.html");
    const homeHtmlRel = "index.html";
    const archivedHomeHtmlRel = path.join("v0.1", "index.html");
    const captured = new Map();
    const capture = new Set([
      usersHtmlRel,
      archivedUsersHtmlRel,
      adminHtmlRel,
      archivedAdminHtmlRel,
      homeHtmlRel,
      archivedHomeHtmlRel,
    ]);
    const missing = [];
    let referenceCount = 0;
    for (const file of stitchedFiles.filter((f) => f.endsWith(".html"))) {
      const raw = await readFile(path.join(outDir, file), "utf8");
      const doc = documentOf(raw);
      const inline = flightText(doc);
      assert.ok(
        !doc.querySelector("[data-cond], [data-feature]") && !/data-(cond|feature)\b/.test(inline),
        `${file} still carries a raw marker`,
      );
      if (capture.has(file)) captured.set(file, raw);
      for (const url of staticReferences(doc, inline)) {
        referenceCount++;
        if (!stitchedPaths.has(url.slice(1))) missing.push(`${file}: ${url}`);
      }
    }
    assert.deepEqual(missing, []);
    assert.ok(referenceCount > 0, "the stitched pages reference _next/static assets");

    // Every navigation payload must carry its build id and no asset URL may
    // carry Vercel's skew-protection query, or the client router rejects the
    // payload and reloads the page on every click (next.config.mjs explains).
    // The payloads are the `index.txt` beside each page; the `__next.*.txt`
    // files beside them are the per-segment prefetch data, a different
    // format (`__next._index.txt`, the root segment, spells the id out as
    // `buildId` before Next 16.4 and `b` from 16.4), checked separately below.
    const payloads = stitchedFiles.filter((file) => path.basename(file) === "index.txt");
    assert.ok(payloads.length > 0, "the export carries navigation payloads");
    for (const file of payloads) {
      const payload = await readFile(path.join(outDir, file), "utf8");
      const row0 = payload.split("\n").find((line) => line.startsWith("0:")) ?? "";
      assert.match(row0, /"b":"[A-Za-z0-9_-]+"/, `${file} names its build id`);
      assert.ok(!payload.includes("?dpl="), `${file} carries no deployment-id query`);
    }
    // The root segment ships as its own prefetch file rather than inlined
    // into its child, because the root not-found page (the docs shell around
    // the 404 body) travels in the root segment of every page: Next renders
    // `app/not-found.tsx` into the root boundary's fallback, so each page's
    // payload carries it. That is the price of a 404 with the sidebar; the
    // file must still name the build and carry no skew query.
    const rootSegments = stitchedFiles.filter(
      (file) => path.basename(file) === "__next._index.txt",
    );
    assert.ok(rootSegments.length > 0, "the export outlines the root segment");
    for (const file of rootSegments) {
      const segment = await readFile(path.join(outDir, file), "utf8");
      assert.match(segment, /"(?:buildId|b)":"[A-Za-z0-9_-]+"/, `${file} names its build id`);
      assert.ok(!segment.includes("?dpl="), `${file} carries no deployment-id query`);
    }

    // The banner floats and reserves no layout space, so nothing in the built
    // CSS may set Fumadocs' banner-height offset: a leftover rule would move
    // the sidebar and TOC down whenever the banner renders.
    const cssFiles = stitchedFiles.filter(
      (file) => file.startsWith(path.join("_next", "static")) && file.endsWith(".css"),
    );
    for (const file of cssFiles) {
      const css = await readFile(path.join(outDir, file), "utf8");
      assert.ok(!css.includes("--fd-banner-height"), `${file} reserves a banner row`);
      // Refer to the TOC note above: a hidden entry breaks the highlight path.
      assert.ok(!css.includes("#nd-toc a[href="), `${file} targets an individual TOC entry`);
    }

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
    const annotated = documentOf(usersHtml);
    const premium = annotated.querySelector('[data-annotation="premium"]');
    assert.ok(premium?.textContent?.includes("Premium-gated body"));
    assert.ok(
      [...annotated.querySelectorAll("strong")].some(
        (strong) =>
          strong.textContent === "Premium" &&
          strong.parentElement?.textContent?.includes("needs a Premium license"),
      ),
    );
    const experimental = annotated.querySelector('[data-annotation="experimental"]');
    assert.ok(experimental?.textContent?.includes("Experimental: Fixture Flag"));
    assert.ok(experimental.textContent.includes("Experimental body"));

    // Version prefix on the two links the ENGINE injects. Every corpus link is
    // prefixed at sync time, but these two are added afterwards by the compile
    // step, so only `linkPrefix` (source.config.ts, from the same
    // `versionBaseUrl` the sync uses) can carry the version into them. The
    // latest version serves at the root and must stay unprefixed; v0.1 must
    // point inside /v0.1 or an archived reader silently lands on the mainline
    // feature-stages / licensing page. admin/index.html is the fixture page
    // that sets no `premium_callout`, so it renders the default callout copy
    // and the licensing link inside it. The licensing link is Markdown and
    // renders through the MDX `a` component, so Next appends the export's
    // trailing slash; the feature-stages link is a plain anchor inside
    // ExperimentalNote and keeps its href verbatim.
    const archivedUsersHtml = captured.get(archivedUsersHtmlRel);
    assert.ok(archivedUsersHtml, "v0.1/admin/users/index.html was in the stitched export");
    const adminHtml = captured.get(adminHtmlRel);
    const archivedAdminHtml = captured.get(archivedAdminHtmlRel);
    assert.ok(adminHtml, "admin/index.html was in the stitched export");
    assert.ok(archivedAdminHtml, "v0.1/admin/index.html was in the stitched export");
    const [usersDoc, archivedUsersDoc, adminDoc, archivedAdminDoc] = [
      usersHtml,
      archivedUsersHtml,
      adminHtml,
      archivedAdminHtml,
    ].map(documentOf);
    assert.ok(linksTo(archivedUsersDoc, "/v0.1/install/releases/feature-stages"));
    assert.ok(!linksTo(archivedUsersDoc, "/install/releases/feature-stages"));
    assert.ok(linksTo(usersDoc, "/install/releases/feature-stages"));
    assert.ok(linksTo(adminDoc, "/admin/licensing"));
    assert.ok(linksTo(archivedAdminDoc, "/v0.1/admin/licensing"));
    assert.ok(!linksTo(archivedAdminDoc, "/admin/licensing"));

    // Manifest state pills. admin/users.md is `"state": ["premium"]` in the
    // fixture manifest: its sidebar item carries the pill as a plain span
    // inside the item's own anchor, and the page shows it under the title as
    // a link to the version's own licensing page (in-site, so the base path
    // and the version prefix both apply; v0.1 must stay inside /v0.1). A page
    // without state, admin/index.md, shows no pills of its own, in the
    // sidebar or under its title.
    const usersItem = sidebarItem(usersDoc, "/admin/users");
    assert.ok(usersItem, "the sidebar lists admin/users");
    const sidebarPills = usersItem.lastChild;
    assert.equal(sidebarPills?.nodeName, "SPAN", "the sidebar item ends with the pills' wrapper");
    assert.equal(sidebarPills.className, "docs-state-pills-sidebar");
    const sidebarPill = sidebarPills.firstChild;
    assert.equal(sidebarPill?.nodeName, "SPAN", "the pill is a plain span");
    assert.equal(sidebarPill.className, "docs-state-pill");
    assert.equal(sidebarPill.dataset.state, "premium");
    assert.equal(sidebarPill.dataset.tone, "purple");
    assert.equal(sidebarPill.dataset.variant, "sidebar");
    assert.equal(sidebarPill.getAttribute("aria-label"), "Premium");
    assert.equal(sidebarPill.textContent, "Premium");
    assert.equal(usersItem.querySelector("a"), null, "the sidebar pill is not a link");
    const usersPills = titlePills(usersDoc);
    assert.ok(usersPills, "the premium page shows pills under its title");
    assert.equal(usersPills.className, "docs-state-pills");
    assert.equal(
      usersPills.previousElementSibling?.tagName,
      "H1",
      "the pills follow the title directly",
    );
    const usersPill = usersPills.querySelector('[data-state="premium"]');
    assert.equal(usersPill?.tagName, "A", "the Premium pill under the title is a link");
    assert.ok(sameHref(usersPill, "/admin/licensing"), "it links to the licensing page");
    assert.equal(usersPill.className, "docs-state-pill");
    assert.equal(usersPill.dataset.tone, "purple");
    assert.equal(usersPill.dataset.variant, "title");
    assert.equal(usersPill.textContent, "Premium");
    assert.equal(usersPill.hasAttribute("target"), false, "the pill stays in this tab");
    const archivedPill = titlePills(archivedUsersDoc)?.querySelector('[data-state="premium"]');
    assert.equal(archivedPill?.tagName, "A");
    assert.ok(
      sameHref(archivedPill, "/v0.1/admin/licensing"),
      "an archived page's pill links inside its own version",
    );
    assert.equal(titlePills(adminDoc), null, "a page without state shows no title pills");
    const adminItem = sidebarItem(adminDoc, "/admin");
    assert.ok(adminItem, "the sidebar lists admin");
    assert.equal(
      adminItem.querySelector(".docs-state-pill"),
      null,
      "a page without state has no sidebar pill",
    );
    assert.ok(
      sidebarItem(adminDoc, "/admin/users")?.querySelector(
        '.docs-state-pill[data-state="premium"]',
      ),
      "the pill on another page's sidebar item still shows",
    );

    // Social cards: the image is the configured generator's URL, with the
    // page's title and its section path, and the page names its own public
    // URL — version prefix, base path from DOCS_SITE_URL, trailing slash.
    // Next escapes the query separators into the attribute, so `&` reads
    // `&amp;` here.
    const meta = (doc, attr, name) =>
      doc.querySelector(`meta[${attr}="${name}"]`)?.getAttribute("content");
    assert.equal(
      meta(archivedUsersDoc, "property", "og:image"),
      "https://example.test/og?title=Managing+users&badge=Administration+%3E+Managing+users&header=Coder+Docs",
    );
    assert.equal(
      meta(archivedUsersDoc, "property", "og:url"),
      "https://example.test/beta-docs/v0.1/admin/users/",
    );
    assert.equal(meta(archivedUsersDoc, "name", "twitter:card"), "summary_large_image");
    assert.equal(meta(archivedUsersDoc, "name", "twitter:site"), "@coderhq");
    assert.equal(meta(archivedUsersDoc, "name", "twitter:image:alt"), "Managing users");
    assert.equal(
      meta(usersDoc, "property", "og:url"),
      "https://example.test/beta-docs/admin/users/",
    );

    // Canonical and indexing: every version serves the same page at the same
    // slug, so both copies name the mainline URL as canonical (`og:url` above
    // keeps naming the page's own URL), and only the archived copy is
    // `noindex, follow`, so the root pass alone enters the index.
    const canonicals = (doc) =>
      [...doc.querySelectorAll('link[rel="canonical"]')].map((link) => link.getAttribute("href"));
    const [homeDoc, archivedHomeDoc] = [homeHtmlRel, archivedHomeHtmlRel].map((rel) =>
      documentOf(captured.get(rel)),
    );
    for (const doc of [usersDoc, archivedUsersDoc]) {
      assert.deepEqual(canonicals(doc), ["https://example.test/beta-docs/admin/users/"]);
    }
    assert.equal(meta(archivedUsersDoc, "name", "robots"), "noindex, follow");
    assert.equal(usersDoc.querySelector('meta[name="robots"]'), null);
    // The home page of each version is canonical to the site home.
    for (const doc of [homeDoc, archivedHomeDoc]) {
      assert.deepEqual(canonicals(doc), ["https://example.test/beta-docs/"]);
    }
    assert.equal(meta(archivedHomeDoc, "name", "robots"), "noindex, follow");
    assert.equal(homeDoc.querySelector('meta[name="robots"]'), null);

    // The banner is runtime-fed: the built page carries its mount and none of
    // its text, so a page opened without /versions.json shows nothing. Both
    // the root and the archived pass must hold this, not just the root.
    // Both halves of the sentence: the lead a manifest `message` can replace,
    // and the link text the component always builds itself.
    for (const [doc, id] of [
      [adminDoc, "0.2"],
      [archivedAdminDoc, "0.1"],
    ]) {
      assert.equal(doc.querySelector("[data-top-banner]")?.childNodes.length, 0);
      const text = doc.documentElement.textContent ?? "";
      assert.ok(!text.includes("Switch back to the classic docs site"), `${id}: no banner link`);
      assert.ok(!text.includes(`Coder ${id} docs`), `${id}: no banner lead`);
    }

    // The link back to the main site, from DOCS_HOME_URL: a plain same-tab
    // anchor in the sidebar footer, on the root and the archived pass alike.
    // The drawer copy is not in the export (the drawer mounts when opened),
    // so the desktop sidebar's is the one asserted here.
    for (const [name, doc] of [
      ["admin/index.html", adminDoc],
      ["v0.1/admin/index.html", archivedAdminDoc],
    ]) {
      const homeLink = doc.querySelector("a[data-home-link]");
      assert.ok(homeLink, `${name} carries the link back to the main site`);
      assert.equal(
        homeLink.getAttribute("href"),
        "https://coder.com/",
        `${name} links to DOCS_HOME_URL`,
      );
      assert.ok(!homeLink.hasAttribute("target"), `${name}: the link opens in the same tab`);
      assert.equal(homeLink.firstChild?.textContent, "coder.com");
      assert.equal(homeLink.querySelector(".sr-only")?.textContent, " (opens the main site)");

      // The icon bar beside the theme switch: Coder's mark back to
      // DOCS_HOME_URL in this tab, then the social links, each an inline
      // glyph in a new tab with an accessible name that says so.
      const home = doc.querySelector('a[aria-label="Coder home"]');
      assert.ok(home, `${name} carries the Coder mark in the icon bar`);
      assert.equal(home.getAttribute("href"), "https://coder.com/");
      assert.ok(!home.hasAttribute("target"), `${name}: the mark opens in the same tab`);
      for (const [label, href] of [
        ["GitHub", "https://github.com/coder/coder"],
        ["X", "https://twitter.com/coderhq"],
        ["LinkedIn", "https://www.linkedin.com/company/coderhq/"],
        ["Discord", "https://cdr.co/discord-t4v3GFQdEF"],
        ["YouTube", "https://www.youtube.com/channel/UCWexK_ECcUU3vEIdb-VYkfw"],
      ]) {
        const link = doc.querySelector(`a[aria-label="${label} (opens in a new tab)"]`);
        assert.ok(link, `${name} carries the ${label} link with its accessible name`);
        assert.equal(link.getAttribute("href"), href, `${name}: ${label} points at ${href}`);
        assert.equal(link.getAttribute("target"), "_blank");
        assert.equal(link.getAttribute("rel"), "noreferrer noopener");
      }
    }
  },
);
