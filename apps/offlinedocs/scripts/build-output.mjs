// Lay the static export out as a Vercel Build Output API directory so it can
// be uploaded with `vercel deploy --prebuilt` from any CI runner, with no
// Vercel-side build and no dependency on the project's build settings.
//
//   out/                      -> .vercel/output/static/
//   vercel.json headers       -> .vercel/output/config.json routes
//
// Requires a completed `next build` (out/ present).
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOutputConfig } from "./build-output-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const outputDir = path.join(appDir, ".vercel", "output");
const staticDir = path.join(outputDir, "static");

const outStat = await stat(outDir).catch(() => undefined);
if (!outStat?.isDirectory()) {
  throw new Error(`build-output: ${outDir} is missing; run \`next build\` first`);
}

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(outDir, staticDir, { recursive: true });

const staticFiles = (await readdir(staticDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) =>
    path.relative(staticDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
  )
  .toSorted();

const vercelJson = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
const config = buildOutputConfig({ headers: vercelJson.headers ?? [], staticFiles });
await writeFile(path.join(outputDir, "config.json"), `${JSON.stringify(config, null, 2)}\n`);

console.log(
  `[build-output] ${staticFiles.length} files in ${path.relative(appDir, staticDir)}, ${config.routes.length} routes`,
);
