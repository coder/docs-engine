// Fails when a static export ships fumadocs-openapi playground code: `node playground-check.mjs <exportDir>`.
import path from "node:path";
import { findPlaygroundCode } from "./playground-check-helpers.mjs";

if (!process.argv[2]) {
  console.error("usage: node playground-check.mjs <exportDir>");
  process.exit(2);
}
const exportDir = path.resolve(process.cwd(), process.argv[2]);
const found = await findPlaygroundCode(exportDir);
if (found.length > 0) {
  console.error(`[playground-check] API playground code in ${found.length} file(s):`);
  for (const { file, markers } of found) console.error(`  - ${file}: ${markers.join(", ")}`);
  process.exit(1);
}
console.log(`[playground-check] ${exportDir}: no API playground code`);
