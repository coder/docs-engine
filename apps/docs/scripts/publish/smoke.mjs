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
// own behaviour (coder.com strips trailing slashes domain-wide, so a bare page
// path is requested here on purpose, and a slash form it redirects is
// followed to the same page). Every request carries a fresh query string so
// the edge cache cannot answer with the previous version; the router's own
// 60-second manifest cache is time-based and no query reaches it, which is
// what the settle window in `probe` is for.
//
// Until coder.com serves a site, `--serve-url` (the workflow's DOCS_SMOKE_URL)
// points the requests at that site's router host instead; sitemap entries are
// still checked against `--site-url`, where the pages will be served.
import { readFile } from "node:fs/promises";
import { siteOriginFor } from "@coder/docs-manifest/path-safety";
import { normalizeBasePath } from "../single-version.mjs";
import { readPublishIndex } from "./publish-index.mjs";
import { expectedPrefixes, hasSitemapEntry } from "./verify.mjs";

/**
 * The public URLs that must answer 200 once the version is live: `text/html`
 * for each page, and `application/xml` with a listed, in-site `<loc>` for the
 * mainline's sitemap.
 * `index` is the parsed `_publish.json`, whose paths are relative to the
 * archive prefix and start with the page prefix (`beta-docs/v0.1/...`).
 */
export function smokeTargets({ plan, basePath: rawBasePath, siteUrl, serveUrl, index }) {
  // The same normalisation verify.mjs applies, so a trailing slash in the
  // variable cannot build a double-slash URL that 404s and rolls back a
  // healthy version.
  const basePath = normalizeBasePath(rawBasePath);
  siteOriginFor(siteUrl, basePath);
  const origin = serveOrigin(serveUrl || siteUrl, basePath);
  const { pagePrefix } = expectedPrefixes(plan, basePath);
  const at = (rel) => `${origin}/${pagePrefix}${rel}`;
  const targets = [{ label: "version root", url: at("/") }];
  // The bare form of the version root only exists for a prefixed version;
  // the mainline's root is the site root.
  if (!plan.root) targets.push({ label: "version root, no trailing slash", url: at("") });
  // Only the mainline has a sitemap; every <loc> must sit under the site URL.
  if (plan.root) {
    const siteRoot = `${siteUrl.replace(/\/+$/, "")}/`;
    targets.push({
      label: "sitemap",
      url: at("/sitemap.xml"),
      contentType: "application/xml",
      validate: (xml) => hasSitemapEntry(xml, siteRoot),
    });
  }
  const page = samplePage(index, pagePrefix);
  if (page) targets.push({ label: `page ${page}, no trailing slash`, url: at(`/${page}`) });
  return targets;
}

function serveOrigin(serveUrl, basePath) {
  try {
    return siteOriginFor(serveUrl, basePath);
  } catch (error) {
    throw new Error(`DOCS_SMOKE_URL ${serveUrl}: ${error.message}`);
  }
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

/** The line printed for a target still failing after the last round, with the reason a 200 failed. */
export function failureLine(r) {
  const why = r.status === 200 && r.valid === false ? " (body check failed)" : "";
  return `FAIL ${r.label}: ${r.url} -> ${r.status || r.type}${why}`;
}

/**
 * Poll every target until all of them answer 200 with their content type
 * (`text/html` unless the target names one) and a passing body check, if it
 * has one, in two consecutive rounds, the second no earlier than `settleMs` after the first round (the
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
      results.push({ ...target, status, type, valid, ok });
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
  const [planFile, indexFile, siteUrl, serveUrl, basePath] = [
    "--plan",
    "--index",
    "--site-url",
    "--serve-url",
    "--base-path",
  ].map((n) => flag(args, n));
  if (!planFile || !indexFile || !siteUrl || basePath === undefined) {
    process.stderr.write(
      "usage: smoke.mjs --plan plan.json --index _publish.json --site-url <https://host/base> [--serve-url <https://host/base>] --base-path </base>\n",
    );
    process.exit(2);
  }
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const index = await readPublishIndex(indexFile);
  const targets = smokeTargets({ plan, basePath, siteUrl, serveUrl, index });
  for (const target of targets) console.log(`checking ${target.label}: ${target.url}`);
  const result = await probe(targets, {
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (line) => console.log(line),
  });
  if (!result.ok) {
    const last = result.rounds.at(-1) ?? [];
    for (const r of last.filter((x) => !x.ok)) console.error(failureLine(r));
    process.exit(1);
  }
  console.log(`the router serves ${plan.ref} (${result.rounds.length} rounds)`);
}
