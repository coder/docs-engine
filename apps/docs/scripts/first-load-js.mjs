// Fails when a page of the static export loads a forbidden library, such as
// zod, in its first-load JavaScript. `node first-load-js.mjs [outDir]` checks
// `outDir`, by default this app's out/, which a completed build must have made.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chunkFile, firstLoadScripts, forbiddenIn } from "./first-load-js-helpers.mjs";
import { documentOf } from "./html-dom.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.join(appDir, "out");

const entries = await readdir(outDir, { recursive: true, withFileTypes: true }).catch((error) => {
  throw new Error(`first-load-js: ${outDir} is missing; build first (${error.message})`);
});
const pages = entries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .toSorted();

/** @type {Map<string, string[]>} chunk file -> pages that load it */
const pagesByChunk = new Map();
for (const page of pages) {
  const doc = documentOf(await readFile(page, "utf8"));
  for (const src of firstLoadScripts(doc)) {
    const file = chunkFile(src);
    pagesByChunk.set(file, [...(pagesByChunk.get(file) ?? []), path.relative(outDir, page)]);
  }
}

const failures = [];
for (const [file, loadedBy] of pagesByChunk) {
  const found = forbiddenIn(await readFile(path.join(outDir, file), "utf8"));
  for (const name of found) {
    failures.push(
      `${name} in ${file}, loaded by ${loadedBy.length} page(s) such as ${loadedBy[0]}`,
    );
  }
}

if (pages.length === 0 || pagesByChunk.size === 0) {
  console.error(`[first-load-js] no pages or scripts found under ${outDir}`);
  process.exit(1);
}
if (failures.length > 0) {
  console.error(`[first-load-js] forbidden code in first-load JavaScript:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `[first-load-js] ${pages.length} page(s), ${pagesByChunk.size} first-load chunk(s): no forbidden libraries`,
);
