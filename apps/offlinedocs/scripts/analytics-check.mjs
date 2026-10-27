// Fails when any page in the offline export carries coder.com's consent
// manager, tag manager, or their footer control, which only the public site
// may load. `node analytics-check.mjs [appDir]`; requires a completed build.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findAnalyticsMarkers } from "./analytics-check-helpers.mjs";

const ownAppDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const appDir = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : ownAppDir;
const outDir = path.join(appDir, "out");

const entries = await readdir(outDir, { recursive: true, withFileTypes: true }).catch((error) => {
  throw new Error(
    `analytics-check: ${outDir} is missing; run \`next build\` first (${error.message})`,
  );
});
const htmlFiles = entries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .toSorted();

const violations = [];
for (const file of htmlFiles) {
  const markers = findAnalyticsMarkers(await readFile(file, "utf8"));
  if (markers.length) violations.push(`${path.relative(outDir, file)}: ${markers.join(", ")}`);
}

if (violations.length > 0) {
  console.error(`[analytics-check] ${violations.length} page(s) carry analytics:`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
if (htmlFiles.length === 0) {
  console.error(`[analytics-check] no pages under ${outDir}`);
  process.exit(1);
}
console.log(`[analytics-check] ${htmlFiles.length} page(s) checked, none carry analytics`);
