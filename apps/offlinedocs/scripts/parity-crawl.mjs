// Compare the static export in out/ against production coder.com/docs:
// for every exported page, fetch the production page at the same route and
// compare the first <h1> and the <title>. Reports missing pages and text
// deltas so a reviewer can approve or chase each one.
//
//   pnpm sync && next build   # with DOCS_ROOT/DOCS_REPO pointing at the corpus
//   node scripts/parity-crawl.mjs [--limit N | --limit=N] [--out-dir DIR | --out-dir=DIR]
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEFAULT_OUT_DIR = path.join(appDir, "out");
const PROD = "https://coder.com/docs";
const CONCURRENCY = 6;
// Next build artifacts and asset dirs, skipped only at the out/ root: a corpus
// section at depth (reference/api) is a real page tree that must be compared.
const ROOT_SKIP_DIRS = ["_next", "images", "brand", "api"];

// Read one "--flag VALUE" / "--flag=VALUE" option from argv, returning
// undefined when the flag is absent and the raw (possibly undefined) value
// when it is present.
function flagValue(argv, flag) {
  const eqForm = argv.find((arg) => arg.startsWith(`${flag}=`));
  const flagIndex = argv.indexOf(flag);
  if (!eqForm && flagIndex === -1) return undefined;
  return { raw: eqForm ? eqForm.slice(flag.length + 1) : argv[flagIndex + 1] };
}

// Parse --limit from argv. Throws on a missing or non-numeric value rather
// than silently comparing zero routes (Number(undefined) is NaN, and
// slice(0, NaN) is empty).
export function parseLimit(argv) {
  const found = flagValue(argv, "--limit");
  if (!found) return Number.POSITIVE_INFINITY;
  const limit = Number(found.raw);
  // Number.isInteger already excludes NaN and the infinities.
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`--limit expects a positive integer, got ${JSON.stringify(found.raw ?? "")}`);
  }
  return limit;
}

// Parse --out-dir from argv (points the crawl at another export; tests use a
// temp dir). A CLI flag rather than an env var so an ambient variable cannot
// silently redirect a parity run at the wrong export.
export function parseOutDir(argv) {
  const found = flagValue(argv, "--out-dir");
  if (!found) return DEFAULT_OUT_DIR;
  if (!found.raw) {
    throw new Error("--out-dir expects a directory path");
  }
  return found.raw;
}

export async function routes(dir, prefix = "") {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (prefix === "" && ROOT_SKIP_DIRS.includes(entry.name)) continue;
      found.push(...(await routes(path.join(dir, entry.name), `${prefix}${entry.name}/`)));
    } else if (entry.name === "index.html") {
      const route = prefix.replace(/\/$/, "");
      // Next build artifacts, not corpus pages.
      if (route === "404" || route === "_not-found") continue;
      found.push(route);
    }
  }
  return found;
}

// The first matching element's text, whitespace collapsed, parsed as a
// browser would rather than matched as text, so nested markup, attributes that
// contain ">", and entities all come out as the reader sees them.
const pick = (html, selector) => {
  const text = new JSDOM(html).window.document.querySelector(selector)?.textContent;
  return text ? text.replace(/\s+/g, " ").trim() || null : null;
};
export const h1Of = (html) => pick(html, "h1");
export const titleOf = (html) => pick(html, "title");

// The text deltas between a local page and its production counterpart
// (empty when the h1 and title both match or are absent on either side).
export function pageDeltas(route, local, prod) {
  const deltas = [];
  const localH1 = h1Of(local);
  const prodH1 = h1Of(prod);
  if (localH1 && prodH1 && localH1 !== prodH1) {
    deltas.push({ route, kind: "h1", local: localH1, prod: prodH1 });
  }
  const localTitle = titleOf(local);
  const prodTitle = titleOf(prod);
  if (localTitle && prodTitle && localTitle !== prodTitle) {
    deltas.push({ route, kind: "title", local: localTitle, prod: prodTitle });
  }
  return deltas;
}

async function main() {
  let limit;
  let outDir;
  try {
    const argv = process.argv.slice(2);
    limit = parseLimit(argv);
    outDir = parseOutDir(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const all = (await routes(outDir)).slice(0, limit);
  if (all.length === 0) {
    console.error(`no routes to compare under ${outDir}; run pnpm sync && next build first`);
    process.exit(1);
  }
  console.log(`comparing ${all.length} routes against ${PROD}`);

  const deltas = [];
  let matched = 0;
  let missing = 0;

  async function compare(route) {
    const local = await readFile(path.join(outDir, route, "index.html"), "utf8");
    const url = route === "" ? `${PROD}/` : `${PROD}/${route}/`;
    let res;
    try {
      res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000) });
    } catch (error) {
      deltas.push({ route, kind: "fetch-error", detail: String(error) });
      return;
    }
    if (!res.ok) {
      missing++;
      deltas.push({ route, kind: `http-${res.status}` });
      return;
    }
    const prod = await res.text();
    const routeDeltas = pageDeltas(route, local, prod);
    if (routeDeltas.length === 0) matched++;
    else deltas.push(...routeDeltas);
  }

  const queue = [...all];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let r = queue.shift(); r !== undefined; r = queue.shift()) await compare(r);
    }),
  );

  console.log(`\nmatched: ${matched}/${all.length}; missing on prod: ${missing}`);
  for (const d of deltas) {
    console.log(
      d.kind === "h1" || d.kind === "title"
        ? `  ${d.kind.toUpperCase()} DELTA /${d.route}: local=${JSON.stringify(d.local)} prod=${JSON.stringify(d.prod)}`
        : `  ${d.kind.toUpperCase()} /${d.route}${d.detail ? `: ${d.detail}` : ""}`,
    );
  }
}

// Run only when executed directly, so tests can import the helpers above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
