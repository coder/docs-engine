#!/usr/bin/env node
// After the manifest write, ask the public site for the version that was just
// published and refuse to call the publish done until the router serves it.
//
// The manifest flip is the one step a reader can see, and the first
// archive-backed publish showed what an unchecked flip costs: the archive was
// complete and verified, the manifest write went through, and every page then
// returned 500 because the router's archive path had never served real
// traffic. Reading the upload back proves the bytes are in the store; only a
// request through the router proves readers get them.
//
// The check goes through the public site, not the router's own host: that is
// the path readers take, it needs no bypass secret, and it covers the proxy's
// own behaviour (coder.com strips trailing slashes, so a bare page path is
// requested here on purpose). Every request carries a fresh query string so
// the edge cache cannot answer with the previous version; the router's own
// 60-second manifest cache is time-based and no query reaches it, which is
// what the settle window in `probe` is for.
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { normalizeBasePath } from "../single-version.mjs";
import { expectedPrefixes } from "./verify.mjs";

/**
 * The public URLs that must answer 200 text/html once the version is live.
 * `index` is the parsed `_publish.json`, whose paths are relative to the
 * archive prefix and start with the page prefix (`beta-docs/v0.1/...`).
 */
export function smokeTargets({ plan, basePath: rawBasePath, siteUrl, index }) {
  // The same normalisation verify.mjs applies, so a trailing slash in the
  // variable cannot build a double-slash URL that 404s and rolls back a
  // healthy version.
  const basePath = normalizeBasePath(rawBasePath);
  const origin = originOf(siteUrl, basePath);
  const { pagePrefix } = expectedPrefixes(plan, basePath);
  const at = (rel) => `${origin}/${pagePrefix}${rel}`;
  const targets = [{ label: "version root", url: at("/") }];
  // The bare form of the version root only exists for a prefixed version;
  // the mainline's root is the site root.
  if (!plan.root) targets.push({ label: "version root, no trailing slash", url: at("") });
  // Only the mainline carries a sitemap; the others are noindex. An empty one
  // is what a build that lost DOCS_SITE_URL or DOCS_VERSION_ROOT writes.
  if (plan.root) {
    targets.push({
      label: "sitemap",
      url: at("/sitemap.xml"),
      contentType: "application/xml",
      validate: hasSitemapEntry,
    });
  }
  const page = samplePage(index, pagePrefix);
  if (page) targets.push({ label: `page ${page}, no trailing slash`, url: at(`/${page}`) });
  return targets;
}

/**
 * Whether `xml` is a sitemap with at least one `<loc>`, found by parsing it:
 * a comment or CDATA section that mentions one does not count.
 *
 * @param {string} xml
 */
export function hasSitemapEntry(xml) {
  const { DOMParser } = new JSDOM("").window;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return false;
  const root = doc.documentElement;
  if (root.localName !== "urlset") return false;
  return root.getElementsByTagNameNS(SITEMAP_NS, "loc").length > 0;
}

/**
 * A page under the prefix, as its bare path (`admin/users`): the shortest
 * `<dir>/index.html` that is not the root, whose last segment carries no dot
 * (a dotted segment is a file to the router's object mapping). Undefined when
 * the export has only a root page.
 */
export function samplePage(index, pagePrefix) {
  const head = pagePrefix ? `${pagePrefix}/` : "";
  const pages = index.files
    .map((file) => file.path)
    .filter((p) => p.startsWith(head) && p.endsWith("/index.html"))
    .map((p) => p.slice(head.length, -"/index.html".length))
    .filter((p) => p !== "" && !p.split("/").at(-1).includes(".") && !p.startsWith("_next"));
  pages.sort((a, b) => a.length - b.length || a.localeCompare(b));
  return pages[0];
}

const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

function originOf(siteUrl, basePath) {
  const url = new URL(siteUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (path !== basePath) {
    throw new Error(`site URL ${siteUrl} does not end with the base path ${basePath}`);
  }
  return url.origin;
}

/**
 * Poll every target until all of them answer 200 text/html in two consecutive
 * rounds, the second no earlier than `settleMs` after the first round (the
 * router refreshes its manifest once a minute, so an early 200 may still be
 * the previous version). A request that hangs past `timeoutMs` counts as a
 * failed round, like a thrown fetch, so a stalled connection never holds the
 * step until the job timeout. Gives up after `attempts` rounds.
 */
export async function probe(
  targets,
  {
    fetch,
    sleep,
    attempts = 15,
    intervalMs = 10_000,
    settleMs = 70_000,
    timeoutMs = 8_000,
    log = () => {},
  },
) {
  const started = Date.now();
  let consecutive = 0;
  const rounds = [];
  for (let round = 1; round <= attempts; round++) {
    const results = [];
    for (const target of targets) {
      const url = `${target.url}${target.url.includes("?") ? "&" : "?"}smoke=${started}-${round}`;
      let status = 0;
      let type = "";
      let valid = true;
      // A referenced timer, not `AbortSignal.timeout`: that one is unreferenced,
      // so a process with nothing else pending can exit before it fires and
      // leave the request hanging forever, which is the failure being guarded.
      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(new DOMException(`no response within ${timeoutMs}ms`, "TimeoutError")),
        timeoutMs,
      );
      try {
        const response = await fetch(url, {
          redirect: "follow",
          headers: { "cache-control": "no-cache" },
          signal: controller.signal,
        });
        status = response.status;
        type = response.headers.get("content-type") ?? "";
        if (target.validate && status === 200) valid = target.validate(await response.text());
      } catch (error) {
        type = String(error);
      } finally {
        clearTimeout(timer);
      }
      const ok = status === 200 && type.includes(target.contentType ?? "text/html") && valid;
      results.push({ ...target, status, type, ok });
      log(
        `${ok ? "ok  " : "wait"} ${target.label} -> ${status || type}${status === 200 && !valid ? " (body check failed)" : ""}`,
      );
    }
    rounds.push(results);
    const allOk = results.every((r) => r.ok);
    consecutive = allOk ? consecutive + 1 : 0;
    if (consecutive >= 2 && Date.now() - started >= settleMs) return { ok: true, rounds };
    if (round < attempts) await sleep(intervalMs);
  }
  return { ok: false, rounds };
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("smoke.mjs")) {
  const args = process.argv.slice(2);
  const [planFile, indexFile, siteUrl, basePath] = [
    "--plan",
    "--index",
    "--site-url",
    "--base-path",
  ].map((n) => flag(args, n));
  if (!planFile || !indexFile || !siteUrl || basePath === undefined) {
    process.stderr.write(
      "usage: smoke.mjs --plan plan.json --index _publish.json --site-url <https://host/base> --base-path </base>\n",
    );
    process.exit(2);
  }
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const index = JSON.parse(await readFile(indexFile, "utf8"));
  const targets = smokeTargets({ plan, basePath, siteUrl, index });
  for (const target of targets) console.log(`checking ${target.label}: ${target.url}`);
  const result = await probe(targets, {
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (line) => console.log(line),
  });
  if (!result.ok) {
    const last = result.rounds.at(-1) ?? [];
    for (const r of last.filter((x) => !x.ok))
      console.error(`FAIL ${r.label}: ${r.url} -> ${r.status || r.type}`);
    process.exit(1);
  }
  console.log(`the router serves ${plan.ref} (${result.rounds.length} rounds)`);
}
