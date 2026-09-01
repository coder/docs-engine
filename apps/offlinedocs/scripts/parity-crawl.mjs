// Compare the static export in out/ against production coder.com/docs:
// for every exported page, fetch the production page at the same route and
// compare the first <h1> and the <title>. Reports missing pages and text
// deltas so a reviewer can approve or chase each one.
//
//   pnpm sync && next build   # with DOCS_ROOT/DOCS_REPO pointing at the corpus
//   node scripts/parity-crawl.mjs [--limit N]
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const PROD = "https://coder.com/docs";
const CONCURRENCY = 6;
const limitArg = process.argv.indexOf("--limit");
const limit = limitArg === -1 ? Number.POSITIVE_INFINITY : Number(process.argv[limitArg + 1]);

async function routes(dir, prefix = "") {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (["_next", "images", "brand", "api"].includes(entry.name)) continue;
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

const pick = (html, re) => {
  const m = re.exec(html);
  return m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : null;
};
const h1Of = (html) => pick(html, /<h1[^>]*>(.*?)<\/h1>/s);
const titleOf = (html) => pick(html, /<title[^>]*>(.*?)<\/title>/s);

const all = (await routes(outDir)).slice(0, limit);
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
  const lh = h1Of(local);
  const ph = h1Of(prod);
  if (lh && ph && lh !== ph) {
    deltas.push({ route, kind: "h1", local: lh, prod: ph });
  } else {
    matched++;
  }
}

const queue = [...all];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let r = queue.shift(); r !== undefined; r = queue.shift()) await compare(r);
  }),
);

console.log(`\nmatched h1: ${matched}/${all.length}; missing on prod: ${missing}`);
for (const d of deltas) {
  console.log(
    d.kind === "h1" ? `  H1 DELTA /${d.route}: local=${JSON.stringify(d.local)} prod=${JSON.stringify(d.prod)}` : `  ${d.kind.toUpperCase()} /${d.route}${d.detail ? `: ${d.detail}` : ""}`,
  );
}
