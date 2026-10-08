// URL and anchor parity between the classic coder.com/docs and this site.
//
// Every URL a reader can reach on the classic site must resolve here to the
// same page, and every heading anchor on it to the same fragment: each page of
// the mainline and every supported line (from coder/coder's docs/manifest.json
// at the line's ref), each anchor the classic renderer gives those pages, and
// the destination of every /docs rule in coder.com's redirects.json.
//
//   node --import tsx scripts/url-parity.mjs --out out
//     Checks a built export. Lines come from lib/versions.ts; the corpus is
//     DOCS_REPO, or the fixture repo the sync generated.
//   node --import tsx scripts/url-parity.mjs --live https://coder.com/beta-docs --repo ../coder
//     Checks a deployed site. Lines come from its versions.json (the mainline
//     and every supported line), refs are read from the coder/coder clone, and
//     the version prefixes the classic site accepts (v2.36, @v2.36.6, ...)
//     are requested too.
//
// Options: --redirects FILE (default: the fixture's, or coder.com's through
// `gh api`), --approved FILE (reviewed deltas that do not fail the check),
// --json FILE (every mismatch), --show N (examples per kind), --concurrency N.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { versionSegment } from "@coder/docs-manifest/version-segment";
import { buildDirRoutes, mapMdPath } from "@coder/docs-transforms";
import {
  applyApprovals,
  classicAnchorIds,
  compareAnchors,
  compileRule,
  destinationSamples,
  followRedirects,
  groupByKind,
  manifestPages,
  pageIds,
  parseClassicDocsPath,
  sitePagePath,
  versionFormPaths,
} from "./url-parity-helpers.mjs";

const execFileAsync = promisify(execFile);
const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const INFO_KINDS = new Set(["redirect-unchecked", "version-url-form-classic"]);

const { values: args } = parseArgs({
  // pnpm forwards the `--` separator itself.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    out: { type: "string" },
    live: { type: "string" },
    repo: { type: "string" },
    redirects: { type: "string" },
    approved: { type: "string" },
    json: { type: "string" },
    show: { type: "string", default: "15" },
    concurrency: { type: "string", default: "8" },
  },
});

if (Boolean(args.out) === Boolean(args.live)) {
  console.error("pass exactly one of --out DIR (a built export) or --live URL (a deployed site)");
  process.exit(2);
}

const fixtureMode = !args.live && !process.env.DOCS_REPO && !args.repo;
if (args.live && !args.repo && !process.env.DOCS_REPO) {
  console.error("live mode reads each line's manifest from a coder/coder clone: pass --repo DIR");
  process.exit(2);
}
const repo = args.repo ?? process.env.DOCS_REPO ?? path.join(appDir, ".cache", "fixture-repo");
if (!existsSync(repo)) {
  console.error(`no corpus repo at ${repo}: pass --repo (a coder/coder clone) or run pnpm sync`);
  process.exit(2);
}

async function pool(items, worker) {
  const queue = [...items];
  const width = Number(args.concurrency);
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await worker(item);
    }),
  );
}

async function git(gitArgs) {
  const { stdout } = await execFileAsync("git", ["-C", repo, ...gitArgs], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

async function resolveRef(ref) {
  for (const candidate of [ref, `origin/${ref}`, `refs/tags/${ref}`]) {
    try {
      await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
      return candidate;
    } catch {}
  }
  throw new Error(`ref ${ref} is not in ${repo}; fetch it first`);
}

async function showFile(ref, file) {
  try {
    return await git(["show", `${ref}:docs/${file}`]);
  } catch {
    return null;
  }
}

async function loadLines() {
  if (args.live) {
    const res = await fetch(`${args.live.replace(/\/$/, "")}/versions.json`);
    if (!res.ok) throw new Error(`versions.json: HTTP ${res.status}`);
    const doc = await res.json();
    const lines = doc.lines
      .filter((line) => line.id === doc.mainline || line.support === "supported")
      .map((line) => ({ id: line.id, ref: line.ref, tag: line.tags?.[0] }));
    return { mainline: doc.mainline, lines };
  }
  const { versions } = await import("../lib/versions.ts");
  const mainline = versions.find((version) => version.latest)?.id ?? versions[0].id;
  return { mainline, lines: versions.map((version) => ({ id: version.id, ref: version.ref })) };
}

async function loadRedirects() {
  if (args.redirects) return JSON.parse(await readFile(args.redirects, "utf8"));
  if (fixtureMode)
    return JSON.parse(await readFile(path.join(appDir, "fixtures", "redirects.json"), "utf8"));
  const { stdout } = await execFileAsync(
    "gh",
    [
      "api",
      "-H",
      "Accept: application/vnd.github.raw",
      "repos/coder/coder.com/contents/redirects.json",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

async function loadApprovals() {
  const file =
    args.approved ??
    (fixtureMode ? path.join(appDir, "fixtures", "url-parity-approved.json") : undefined);
  if (!file || !existsSync(file)) return [];
  return JSON.parse(await readFile(file, "utf8"));
}

const pages = new Map();
const classicAnchors = new Map();

function fetchPage(sitePath) {
  if (!pages.has(sitePath)) pages.set(sitePath, readSitePage(sitePath));
  return pages.get(sitePath);
}

async function readSitePage(sitePath) {
  if (args.out) {
    const file = path.join(args.out, sitePath, "index.html");
    return existsSync(file)
      ? { ok: true, html: await readFile(file, "utf8") }
      : { ok: false, status: 404 };
  }
  const url = `${args.live.replace(/\/$/, "")}${sitePath === "/" ? "/" : sitePath}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "user-agent": "coder-docs-url-parity" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status >= 500 && attempt < 2) continue;
      return res.ok ? { ok: true, html: await res.text() } : { ok: false, status: res.status };
    } catch (error) {
      if (attempt >= 2) return { ok: false, status: 0, error: String(error) };
    }
  }
}

const classicUrl = (line, mainline, route) => {
  const prefix = line.id === mainline ? "" : `/${versionSegment(line.id)}`;
  return `/docs${prefix}${route ? `/${route}` : ""}`;
};

async function checkLine(line, mainline, mismatches, stats) {
  const ref = await resolveRef(line.ref);
  const manifest = JSON.parse(await git(["show", `${ref}:docs/manifest.json`]));
  const classicPages = manifestPages(manifest);
  const allMd = (await git(["ls-tree", "-r", "--name-only", ref, "--", "docs/"]))
    .split("\n")
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice("docs/".length));
  const dirRoutes = buildDirRoutes(allMd);
  stats.pages += classicPages.length;

  await pool(classicPages, async ({ route, file }) => {
    const url = classicUrl(line, mainline, route);
    const expected = sitePagePath(line.id, mainline, route);
    const page = await fetchPage(expected);
    if (!page.ok) {
      const engineRoute = allMd.includes(file) ? mapMdPath(file, dirRoutes).route : null;
      const moved = engineRoute !== null && engineRoute !== route;
      if (moved && (await fetchPage(sitePagePath(line.id, mainline, engineRoute))).ok) {
        mismatches.push({
          kind: "path-changed",
          url,
          expected,
          found: sitePagePath(line.id, mainline, engineRoute),
        });
      } else {
        mismatches.push({ kind: "missing-page", url, expected, status: page.status });
      }
      return;
    }
    const markdown = await showFile(ref, file);
    if (markdown === null) return;
    const ids = await classicAnchorIds(markdown);
    classicAnchors.set(expected, new Set(ids));
    stats.anchors += ids.length;
    for (const { anchor, renamedTo, reason } of compareAnchors(ids, pageIds(page.html))) {
      mismatches.push({
        kind: renamedTo ? "anchor-changed" : "anchor-missing",
        url,
        anchor,
        renamedTo,
        reason,
      });
    }
  });
  return classicPages;
}

async function checkVersionForms(line, mainline, sampleRoute, pageCount, mismatches) {
  if (!(await fetchPage(sitePagePath(line.id, mainline, sampleRoute))).ok) return;
  const forms = versionFormPaths(line, sampleRoute);
  await pool(forms, async ({ path: form, kind }) => {
    const page = await readSitePage(form);
    if (!page.ok) {
      mismatches.push({
        kind,
        url: `/docs${form}`,
        expected: sitePagePath(line.id, mainline, sampleRoute),
        status: page.status,
        affects: pageCount,
      });
    }
  });
}

async function checkRedirects(rules, lines, mainline, classicRoutes, mismatches, stats) {
  const compiled = rules.map(compileRule);
  const tags = lines.flatMap((line) =>
    line.tag ? [`v${line.tag}`] : /^\d+\.\d+$/.test(line.id) ? [`v${line.id}.0`] : [],
  );
  const relevant = compiled.filter(
    ({ rule }) => rule.source.startsWith("/docs") || rule.destination.startsWith("/docs"),
  );
  stats.redirects = relevant.length;
  await pool(relevant, async (rule) => {
    const samples = destinationSamples(rule, { tags, pages: classicRoutes });
    if (samples.length === 0) {
      mismatches.push({
        kind: "redirect-unchecked",
        url: rule.rule.source,
        target: rule.rule.destination,
      });
      return;
    }
    for (const sample of samples) {
      const followed = followRedirects(sample.from, compiled);
      if (followed.loop) {
        mismatches.push({ kind: "redirect-loop", url: sample.from, target: followed.target });
        continue;
      }
      if (/^https?:\/\//.test(followed.target)) continue;
      const parsed = parseClassicDocsPath(followed.target);
      if (parsed === null) continue;
      if (parsed.outside) {
        mismatches.push({
          kind: "redirect-target-outside",
          url: sample.from,
          target: followed.target,
          outside: parsed.outside,
        });
        continue;
      }
      const expected = sitePagePath(parsed.line ?? mainline, mainline, parsed.slug);
      const page = await fetchPage(expected);
      if (!page.ok) {
        mismatches.push({
          kind: "redirect-target-missing",
          url: sample.from,
          target: followed.target,
          expected,
          status: page.status,
        });
      } else if (parsed.anchor && !pageIds(page.html).has(parsed.anchor)) {
        mismatches.push({
          kind: "redirect-anchor-missing",
          url: sample.from,
          target: followed.target,
          anchor: parsed.anchor,
          classic: classicAnchors.get(expected)?.has(parsed.anchor) ? "present" : "missing too",
        });
      }
    }
  });
}

function describe(mismatch) {
  const detail = { ...mismatch };
  detail.kind = undefined;
  detail.url = undefined;
  const rest = Object.entries(detail)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  return `${mismatch.url}${rest ? `  ${rest}` : ""}`;
}

const { mainline, lines } = await loadLines();
const redirects = await loadRedirects();
const approvals = await loadApprovals();
const mismatches = [];
const stats = { pages: 0, anchors: 0, redirects: 0 };

let mainlineRoutes = [];
for (const line of lines) {
  const classicPages = await checkLine(line, mainline, mismatches, stats);
  if (line.id === mainline) mainlineRoutes = classicPages.map((page) => page.route);
  if (args.live) {
    const sample = classicPages.find((page) => page.route.includes("/"))?.route ?? "";
    await checkVersionForms(line, mainline, sample, classicPages.length, mismatches);
  }
}
await checkRedirects(redirects, lines, mainline, mainlineRoutes, mismatches, stats);

const failingKinds = mismatches.filter((mismatch) => !INFO_KINDS.has(mismatch.kind));
const info = mismatches.filter((mismatch) => INFO_KINDS.has(mismatch.kind));
const { failing, approved, stale } = applyApprovals(failingKinds, approvals);
const show = Number(args.show);

console.log(
  `url parity: ${stats.pages} classic pages across ${lines.length} lines (${lines.map((line) => line.id).join(", ")}; mainline ${mainline}), ${stats.anchors} anchors, ${stats.redirects} /docs redirects, against ${args.live ?? args.out}`,
);
for (const [kind, items] of groupByKind(failing)) {
  console.log(`\n${kind}: ${items.length}`);
  for (const item of items.slice(0, show)) console.log(`  ${describe(item)}`);
  if (items.length > show) console.log(`  ... ${items.length - show} more`);
}
for (const [kind, items] of groupByKind(info)) {
  console.log(`\n${kind} (not failing, review by hand): ${items.length}`);
  for (const item of items.slice(0, show)) console.log(`  ${describe(item)}`);
}
if (approved.length > 0) console.log(`\napproved deltas: ${approved.length}`);
for (const entry of stale)
  console.warn(`stale approval, matches nothing: ${JSON.stringify(entry)}`);
if (args.json) {
  await writeFile(
    args.json,
    `${JSON.stringify({ stats, mainline, lines, failing, approved, info, stale }, null, 2)}\n`,
  );
}
console.log(
  failing.length === 0
    ? "\nno unapproved mismatches"
    : `\n${failing.length} unapproved mismatch(es)`,
);
process.exit(failing.length === 0 ? 0 : 1);
