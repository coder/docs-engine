import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFile, cp, mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  CANONICAL_LAYOUT,
  parseManifestItems,
  resolveRoute,
  versionSegment,
} from "@coder/docs-manifest";
// The router's own mapping, imported from the router rather than reimplemented
// here: the whole point of the round-trip below is that the two halves of the
// path contract are the same code, not two hand-written literal sets that can
// drift apart while both suites stay green.
import { archiveKey } from "../../router/lib/archive.ts";
import { documentOf, flightText, pageShellTags, urlAttributes } from "./html-dom.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// The publisher workflow builds through `pnpm turbo run build
// --filter=@coder/docs-site`, not a plain `pnpm run build` inside apps/docs:
// Turborepo only passes through the environment variables a task declares
// (turbo.json), so this must go through turbo too, from the repo root, or a
// regression there would build and pass with the
// fixture corpus while the actual publisher silently ships it as a real
// version.
const repoRoot = path.dirname(path.dirname(appDir));
const run = (args, env, cwd = appDir) => {
  const result = spawnSync("pnpm", args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error(`${args.join(" ")} failed`);
};
const listFiles = async (dir) =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));

async function buildSingle(env) {
  const published = { ...env, DOCS_PUBLISH: "1" };
  run(["turbo", "run", "build", "--filter=@coder/docs-site"], published, repoRoot);
  run(["--filter", "@coder/docs-site", "archive:layout"], published, repoRoot);
  return path.join(appDir, ".archive");
}

const fixture = {
  DOCS_ROOT: path.join(appDir, "fixtures", "docs"),
  DOCS_SOURCE_REPO: "https://github.com/coder/coder",
  DOCS_ENGINE_SHA: "0123456789abcdef0123456789abcdef01234567",
};

const BASE_PATH = "/beta-docs";
const SITE_URL = "https://coder.com/beta-docs";
const store = "https://abc123.private.blob.vercel-storage.com";
const shaFor = { 0.1: "a".repeat(40), 0.2: "b".repeat(40) };
const prefixFor = (id) => `versions/${id}/${shaFor[id]}`;
const item = (id) => ({
  id,
  label: `v${id}`,
  ref: `release/${id}`,
  sha: shaFor[id],
  deployment: `${store}/${prefixFor(id)}`,
  publishedAt: "2026-09-05T00:00:00Z",
  layout: CANONICAL_LAYOUT,
});
// 0.2 is the mainline (the root version), 0.1 an ordinary line: exactly the
// two fixtures built below.
const manifest = parseManifestItems({
  "line_0-1": item("0.1"),
  "line_0-2": item("0.2"),
  mainline: "0.2",
});

/**
 * The one seam a 404 in production hides behind: the layout writes keys, the
 * router computes keys, and nothing else compares them. Take request paths of
 * the shapes a reader actually sends, put them through the router's own
 * `resolveRoute` and `archiveKey`, and require every resulting key to name a
 * file the layout just wrote into `_publish.json`.
 *
 * @param {string} out - the .archive directory the layout just produced
 * @param {{ id: string; root: boolean }} version
 */
async function assertRoundTrip(out, { id, root }) {
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  const written = new Set(index.files.map((file) => file.path));
  const prefix = prefixFor(id);
  const base = root ? BASE_PATH : `${BASE_PATH}/${versionSegment(id)}`;
  const asset = [...written].find((file) => file.startsWith(`${base.slice(1)}/_next/static/`));
  assert.ok(
    asset,
    `${id}: the layout wrote fingerprinted assets under ${base.slice(1)}/_next/static/`,
  );
  const requestPaths = [
    base,
    `${base}/admin`,
    // The navigation payload the client requests for a page linked without a slash.
    `${base}/admin.txt`,
    `/${asset}`,
    `${base}/api/search`,
    // The plain-text channel: a page's markdown twin and the two index files
    // must map to keys this publish actually wrote, the same round trip as a
    // page (the twins are the one family of keys that is neither a directory
    // page nor an asset).
    `${base}/admin.md`,
    `${base}/admin/users.md`,
    `${base}/llms.txt`,
    `${base}/llms-full.txt`,
    // Every line answers at its canonical segment, the mainline included,
    // whose keys are the root-laid-out ones.
    `${BASE_PATH}/${versionSegment(id)}`,
    `${BASE_PATH}/${versionSegment(id)}/admin`,
    `${BASE_PATH}/${versionSegment(id)}/admin.md`,
  ];
  for (const requestPath of requestPaths) {
    const target = resolveRoute(requestPath, manifest, { basePath: BASE_PATH });
    assert.ok(target, `${requestPath} resolves to a version`);
    assert.equal(target.versionId, id, `${requestPath} resolves to ${id}`);
    const mapped = archiveKey(target);
    assert.equal(mapped.kind, "object", `${requestPath} maps to an object, not a redirect`);
    assert.ok(mapped.key.startsWith(`${prefix}/`), `${requestPath} stays inside ${prefix}`);
    const key = mapped.key.slice(prefix.length + 1);
    assert.ok(written.has(key), `${requestPath} -> ${key} is not in _publish.json`);
  }
  // Every entry records the canonical layout, so beta's old form is not-found.
  assert.equal(resolveRoute(`${BASE_PATH}/@${id}/admin/`, manifest, { basePath: BASE_PATH }), null);
  // The slash form maps to the same page object as the bare path the site
  // serves, since the router serves both forms.
  const slashed = archiveKey(resolveRoute(`${base}/admin/`, manifest, { basePath: BASE_PATH }));
  assert.equal(slashed.kind, "object");
  assert.ok(
    written.has(slashed.key.slice(prefix.length + 1)),
    `${base}/admin/ -> ${slashed.key} is in _publish.json`,
  );
}

// Non-root line under the beta base path.
{
  const out = await buildSingle({
    ...fixture,
    DOCS_VERSION_ID: "0.1",
    DOCS_VERSION_REF: "release/0.1",
    DOCS_VERSION_CHANNEL: "stable",
    DOCS_BASE_PATH: "/beta-docs",
  });
  const files = await listFiles(out);
  assert.ok(
    files.includes("beta-docs/v0.1/admin/index.html"),
    "page under base path and version prefix",
  );
  assert.ok(
    files.some((f) => f.startsWith("beta-docs/v0.1/_next/static/")),
    "_next under the version prefix",
  );
  assert.ok(files.includes("beta-docs/v0.1/api/search"), "search index under the version prefix");
  // Root-relative image and favicon URLs must carry the base path, or the host
  // (coder.com) would be asked for /images/... and /favicon-*.svg at its root.
  // Corpus images also carry the version prefix and ship under it: an
  // unprefixed /beta-docs/images/... is answered by the mainline, which has
  // another version's file or none at all.
  const nonRoot = documentOf(await readFile(path.join(out, "beta-docs/v0.1/index.html"), "utf8"));
  assert.ok(
    nonRoot.querySelector('img[src="/beta-docs/v0.1/images/logo.svg"]'),
    "image src carries the base path and the version prefix",
  );
  assert.ok(files.includes("beta-docs/v0.1/images/logo.svg"), "image under the version prefix");
  assert.ok(
    !files.some((f) => f.startsWith("beta-docs/images/")),
    "no corpus image outside the version prefix",
  );
  assert.ok(
    nonRoot.querySelector('link[href="/beta-docs/favicon-light.svg"]'),
    "favicon href carries the base path",
  );
  assert.ok(!files.some((f) => f.startsWith("beta-docs/_next/")), "no unprefixed _next");
  const admin = documentOf(
    await readFile(path.join(out, "beta-docs", "v0.1", "admin", "index.html"), "utf8"),
  );
  const adminUrls = urlAttributes(admin);
  assert.ok(
    adminUrls.some((url) => url.startsWith("/beta-docs/v0.1/_next/static/")),
    "asset URLs carry the asset prefix",
  );
  // The small-screen TOC is the inline list under the title, in the static
  // markup of the published page; fumadocs' sticky popover is not rendered.
  // The users page is the fixture with headings in its TOC (the admin index
  // keeps its headings inside a tabs block, which the TOC leaves out).
  const users = documentOf(
    await readFile(path.join(out, "beta-docs", "v0.1", "admin", "users", "index.html"), "utf8"),
  );
  assert.match(
    users.querySelector("details[data-inline-toc] > summary")?.textContent ?? "",
    /^On this page/,
  );
  assert.equal(users.querySelector("[data-toc-popover]"), null, "the sticky TOC popover is gone");
  assert.equal(
    admin.querySelector("[data-toc-popover]"),
    null,
    "no page renders the sticky TOC popover",
  );
  assert.ok(
    !adminUrls.some((url) => url.startsWith("/_next/static/")) &&
      !flightText(admin).includes('"/_next/static/'),
    "no root-relative asset URLs",
  );
  assert.ok(
    flightText(admin).includes('"search":{"from":"/beta-docs/v0.1/api/search"'),
    "search client fetches the versioned index",
  );
  // The plain-text channel lands under the version's PAGE prefix (not its
  // asset prefix), one markdown twin per page plus the two index files.
  assert.ok(files.includes("beta-docs/v0.1/index.md"), "the version root page's twin");
  assert.ok(
    files.includes("beta-docs/v0.1/admin.md"),
    "a section page's twin, beside its children's directory",
  );
  assert.ok(files.includes("beta-docs/v0.1/admin/users.md"), "a child page's twin");
  // Each twin is published at its page's own path with `.md` appended, and
  // nothing under the staging directory the routes
  // generate into. Every key must also stay inside the path allowlist of
  // coder.com's rewrite to the router, or it would be published but unreachable.
  assert.deepEqual(
    files.filter((f) => f.split("/").includes("llms.mdx")),
    [],
    "no staging directory is published",
  );
  for (const key of files.filter((f) => f.endsWith(".md"))) {
    assert.match(key, /^[A-Za-z0-9@._/-]*$/, `${key} matches the rewrite allowlist`);
  }
  assert.ok(files.includes("beta-docs/v0.1/llms.txt"), "llms.txt under the version prefix");
  assert.ok(
    files.includes("beta-docs/v0.1/llms-full.txt"),
    "llms-full.txt under the version prefix",
  );
  // The export emits the root version's three files as 404-bodied fillers:
  // `output: "export"` refuses a route that generates nothing, and this build
  // compiled no root version. The layout drops them rather than publishing
  // objects that answer 200 with `Not found`; an unprefixed request resolves
  // to the MAINLINE's own archive prefix anyway, never to this one.
  for (const filler of [
    "beta-docs/llms.txt",
    "beta-docs/llms-full.txt",
    "beta-docs/index.md",
    "beta-docs/sitemap.xml",
  ]) {
    assert.ok(!files.includes(filler), `${filler} is not published`);
  }
  assert.equal(
    resolveRoute("/beta-docs/llms.txt", manifest, { basePath: BASE_PATH })?.versionId,
    "0.2",
    "an unprefixed llms.txt request belongs to the mainline, not to this version",
  );
  const twin = await readFile(path.join(out, "beta-docs/v0.1/admin/users.md"), "utf8");
  assert.match(twin, /^# Managing users$/m, "the twin opens with the page title");
  assert.deepEqual(pageShellTags(twin), [], "the twin carries no page shell");
  // Every root-relative URL a twin or llms-full.txt carries must name the
  // deployment, not the origin root. Next applies its own basePath to the
  // links a PAGE renders; this markdown snapshot is taken in the remark phase
  // and never passes through that, so the collection hands the base path to
  // `createCoderMdxOptions` instead. Without it every link here 404s.
  const full = await readFile(path.join(out, "beta-docs/v0.1/llms-full.txt"), "utf8");
  for (const [label, body] of [
    ["the twin", twin],
    ["llms-full.txt", full],
  ]) {
    for (const link of body.matchAll(/]\((\/[^)]*)\)/g)) {
      assert.ok(
        link[1] === "/beta-docs" || link[1].startsWith("/beta-docs/"),
        `${link[1]} carries the base path in ${label}`,
      );
      assert.ok(
        !link[1].split(/[?#]/, 1)[0].endsWith("/"),
        `${link[1]} names its page without a trailing slash in ${label}`,
      );
    }
  }
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  assert.equal(index.version, 1);
  assert.equal(index.files.length, files.length - 1, "index lists every file but itself");
  assert.equal(
    index.files.find((f) => f.path === "beta-docs/v0.1/api/search")?.contentType,
    "application/json; charset=utf-8",
  );
  assert.equal(
    index.files.find((f) => f.path === "beta-docs/v0.1/admin/users.md")?.contentType,
    "text/markdown; charset=utf-8",
  );
  assert.equal(
    index.files.find((f) => f.path === "beta-docs/v0.1/llms.txt")?.contentType,
    "text/plain; charset=utf-8",
  );
  assert.equal(
    index.files.find((f) => f.path === "beta-docs/v0.1/llms-full.txt")?.contentType,
    "text/plain; charset=utf-8",
  );
  // The corpus video the sync ships (see stitch-parity.e2e.mjs) is uploaded
  // as video, not as an untyped blob: Safari refuses to play an
  // application/octet-stream video. Corpus media ships under the version
  // prefix, like the image assertions above. More generally,
  // nothing the layout produces may fall through to octet-stream; a new file
  // kind needs a type in @coder/docs-manifest/content-types before it can ship.
  assert.equal(
    index.files.find((f) => f.path === "beta-docs/v0.1/images/demo.mp4")?.contentType,
    "video/mp4",
  );
  assert.deepEqual(
    index.files
      .filter((f) => f.contentType === "application/octet-stream" && !f.path.endsWith(".i8"))
      .map((f) => f.path),
    [],
    "every archive object has a real content type",
  );
  const cssPaths = files.filter(
    (f) => f.startsWith("beta-docs/v0.1/_next/static/") && f.endsWith(".css"),
  );
  const css = (await Promise.all(cssPaths.map((f) => readFile(path.join(out, f), "utf8")))).join(
    "\n",
  );
  for (const family of ["Geist Variable", "Geist Mono Variable", "LayGrotesk", "FT System Mono"]) {
    assert.match(
      css,
      new RegExp(`@font-face\\{[^}]*font-family:["']?${family}["']?[;}]`),
      `the built CSS declares @font-face for ${family}`,
    );
  }
  const fontFiles = files.filter((f) => f.endsWith(".woff2"));
  assert.ok(fontFiles.length > 0, "at least one .woff2 lands in the archive");
  for (const cssPath of cssPaths) {
    const body = await readFile(path.join(out, cssPath), "utf8");
    for (const ref of body.matchAll(/url\(([^)]*\.woff2)\)/g)) {
      // coder.com's faces (coder-com-fonts.css) load from coder.com, not the archive.
      if (/^["']?https:\/\/coder\.com\/fonts\//.test(ref[1])) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(cssPath), ref[1]));
      assert.ok(files.includes(resolved), `${ref[1]} in ${cssPath} names an archived file`);
    }
  }
  for (const f of fontFiles) {
    assert.ok(f.startsWith("beta-docs/v0.1/_next/static/"), `${f} lives under the asset prefix`);
    assert.equal(
      index.files.find((entry) => entry.path === f)?.contentType,
      "font/woff2",
      `${f} is typed as a font`,
    );
  }
  await assertRoundTrip(out, { id: "0.1", root: false });
}

// The root line builds from a git copy of the fixture with known history: one
// commit of every file, then a later edit to the users page alone.
const FIRST_COMMIT = "2026-01-05T10:00:00Z";
const USERS_EDIT = "2026-02-05T10:00:00+01:00";
async function datedFixture() {
  const repo = await mkdtemp(path.join(tmpdir(), "single-version-dated-"));
  const docs = path.join(repo, "docs");
  await cp(fixture.DOCS_ROOT, docs, { recursive: true });
  const git = (args, date) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], {
      cwd: repo,
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  git(["init", "-q", "-b", "main"]);
  git(["add", "-A"]);
  git(["-c", "commit.gpgsign=false", "commit", "-q", "-m", "fixture"], FIRST_COMMIT);
  await appendFile(path.join(docs, "admin", "users.md"), "\nEdited.\n");
  git(["-c", "commit.gpgsign=false", "commit", "-q", "-am", "edit users"], USERS_EDIT);
  return docs;
}

// Root (mainline) line under the beta base path.
{
  const out = await buildSingle({
    ...fixture,
    DOCS_ROOT: await datedFixture(),
    DOCS_VERSION_ID: "0.2",
    DOCS_VERSION_REF: "release/0.2",
    DOCS_VERSION_CHANNEL: "mainline",
    DOCS_VERSION_ROOT: "1",
    DOCS_BASE_PATH: "/beta-docs",
    DOCS_SITE_URL: SITE_URL,
  });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/admin/index.html"), "root pages under the base path only");
  assert.ok(
    files.some((f) => f.startsWith("beta-docs/_next/static/")),
    "_next under the base path",
  );
  assert.ok(files.includes("beta-docs/api/search"), "search index at the base path");
  assert.deepEqual(
    files.filter((f) => f.startsWith("beta-docs/home-prototype/")),
    [],
    "no prototype route is published",
  );
  // Nothing may carry the root version's own prefix: its pages and assets are
  // laid out at the base path, and the router reads `v0.2` requests from those
  // keys. The export emits the plain-text channel under that prefix too (the
  // route has to generate a path in every build), and the layout drops those
  // copies rather than publishing a second, duplicate set of objects.
  const rootSegment = `beta-docs/${versionSegment("0.2")}/`;
  assert.deepEqual(
    files.filter((f) => f.startsWith(rootSegment)),
    [],
    "the root version's own prefix carries nothing",
  );
  assert.ok(files.includes("beta-docs/llms.txt"), "llms.txt at the base path");
  assert.ok(files.includes("beta-docs/llms-full.txt"), "llms-full.txt at the base path");
  assert.ok(files.includes("beta-docs/admin/users.md"), "the twins sit at the base path too");
  assert.ok(files.includes("beta-docs/index.md"), "the root page's twin is index.md");
  assert.deepEqual(
    files.filter((f) => f.split("/").includes("llms.mdx")),
    [],
    "no staging directory is published",
  );
  const rootIndex = await readFile(path.join(out, "beta-docs", "llms.txt"), "utf8");
  // Every link carries the base path, so the file is correct at the URL the
  // router serves it from rather than at this deployment's own root.
  for (const link of rootIndex.matchAll(/^- \[[^\]]+]\(([^)]+)\)/gm)) {
    assert.ok(link[1].startsWith("/beta-docs"), `${link[1]} carries the base path`);
  }
  const rootAdmin = documentOf(
    await readFile(path.join(out, "beta-docs", "admin", "index.html"), "utf8"),
  );
  assert.ok(
    urlAttributes(rootAdmin).some((url) => url.startsWith("/beta-docs/_next/static/")),
    "asset URLs carry the base path",
  );
  // The sitemap lists exactly the canonical URLs the root pages declare. A
  // DOCS_SITE_URL dropped on the way through turbo would publish an empty one.
  const canonicals = new Set();
  for (const file of files.filter((f) => f.startsWith("beta-docs/") && f.endsWith("/index.html"))) {
    if (file.split("/").includes("_next")) continue;
    const href = documentOf(await readFile(path.join(out, file), "utf8"))
      .querySelector('link[rel="canonical"]')
      ?.getAttribute("href");
    if (href) canonicals.add(href);
  }
  assert.ok(canonicals.size > 1, "the root pages declare canonical links");
  const sitemapXml = await readFile(path.join(out, "beta-docs/sitemap.xml"), "utf8");
  const sitemap = new new JSDOM("").window.DOMParser().parseFromString(
    sitemapXml,
    "application/xml",
  );
  assert.equal(sitemap.getElementsByTagName("parsererror").length, 0, "sitemap.xml is well-formed");
  const locs = [...sitemap.getElementsByTagName("loc")].map((loc) => loc.textContent);
  assert.equal(new Set(locs).size, locs.length, "no URL is listed twice");
  assert.deepEqual(
    [...locs].sort(),
    [...canonicals].sort(),
    "the sitemap lists the canonical hrefs",
  );
  // Each entry is dated from git: the edited page alone carries the later date.
  const lastmods = Object.fromEntries(
    [...sitemap.getElementsByTagName("url")].map((url) => [
      url.getElementsByTagName("loc")[0]?.textContent,
      url.getElementsByTagName("lastmod")[0]?.textContent,
    ]),
  );
  for (const [loc, lastmod] of Object.entries(lastmods)) {
    const expected = loc === `${SITE_URL}/admin/users` ? USERS_EDIT : FIRST_COMMIT;
    assert.equal(lastmod, expected, `${loc} lastmod`);
  }
  assert.ok(`${SITE_URL}/admin/users` in lastmods, "the edited page is listed");
  const published = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  assert.equal(
    published.files.find((f) => f.path === "beta-docs/sitemap.xml")?.contentType,
    "application/xml; charset=utf-8",
    "sitemap.xml is published as XML",
  );
  await assertRoundTrip(out, { id: "0.2", root: true });
}

console.log("single-version e2e: ok");
