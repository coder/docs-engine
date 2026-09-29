// Verifies every <script> the static export emits is permitted by the
// script-src an app ships in its vercel.json, so a Next.js or fumadocs
// upgrade that adds a new inline or off-origin script fails CI instead of
// quietly shipping past the CSP.
//
// Shared by every app that ships this CSP shape (apps/offlinedocs,
// apps/docs): `node csp-check.mjs [appDir]` checks `appDir` (its `out/` and
// its `vercel.json`), resolved against the current working directory;
// omitted, it defaults to this script's own app (apps/offlinedocs).
//
// Requires a completed `next build` (out/ present).
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkScript, extractScripts, parseCsp } from "./csp-check-helpers.mjs";

const ownAppDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const appDir = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : ownAppDir;
const outDir = path.join(appDir, "out");

const outEntries = await readdir(outDir, { recursive: true, withFileTypes: true }).catch(
  (error) => {
    throw new Error(`csp-check: ${outDir} is missing; run \`next build\` first (${error.message})`);
  },
);
const htmlFiles = outEntries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .toSorted();

const vercelJson = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
const globalRule = vercelJson.headers.find((rule) => rule.source === "/(.*)");
const cspHeader = globalRule?.headers.find((header) => header.key === "Content-Security-Policy");
if (!cspHeader) {
  throw new Error("csp-check: vercel.json has no global Content-Security-Policy header");
}

const scriptSrc = parseCsp(cspHeader.value)["script-src"];
if (!scriptSrc) {
  throw new Error("csp-check: vercel.json's Content-Security-Policy has no script-src directive");
}

let scriptCount = 0;
let inlineCount = 0;
let srcCount = 0;
const violations = [];

for (const file of htmlFiles) {
  const html = await readFile(file, "utf8");
  const rel = path.relative(appDir, file);
  for (const script of extractScripts(html)) {
    scriptCount++;
    if (script.type === "inline") inlineCount++;
    else srcCount++;
    const result = checkScript(script, scriptSrc);
    if (!result.ok) violations.push(`${rel}: ${result.reason}`);
  }
}

if (violations.length > 0) {
  console.error(`[csp-check] ${violations.length} script(s) not permitted by script-src:`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log(
  `[csp-check] ${htmlFiles.length} page(s), ${scriptCount} script(s) checked ` +
    `(${inlineCount} inline, ${srcCount} src) — all permitted by script-src`,
);
