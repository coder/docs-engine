// Loader options are in Turbopack's cache key; fumadocs-mdx declares no dependency on the pipeline.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const LOADER_PREFIX = "fumadocs-mdx/";

async function listFiles(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

// Every workspace package's dist/ plus the lockfile (fumadocs, Shiki, remark/rehype plugins).
export async function mdxPipelineDigest(repoRoot) {
  const packagesDir = path.join(repoRoot, "packages");
  const packages = (await readdir(packagesDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(packagesDir, entry.name, "dist"));
  const files = [path.join(repoRoot, "pnpm-lock.yaml")];
  for (const dist of packages) files.push(...(await listFiles(dist)));
  files.sort();

  const hash = createHash("sha256");
  for (const file of files) {
    let content;
    try {
      content = await readFile(file);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    hash.update(path.relative(repoRoot, file)).update("\0").update(content).update("\0");
  }
  return hash.digest("hex");
}

export function keyMdxLoaders(nextConfig, digest) {
  const rules = nextConfig.turbopack?.rules ?? {};
  let keyed = 0;
  for (const rule of Object.values(rules)) {
    for (const loader of rule?.loaders ?? []) {
      if (typeof loader !== "object" || !loader.loader?.startsWith(LOADER_PREFIX)) continue;
      loader.options = { ...loader.options, pipelineDigest: digest };
      keyed++;
    }
  }
  // None found means fumadocs-mdx changed how it registers loaders.
  if (keyed === 0)
    throw new Error("mdx-cache-key: no fumadocs-mdx loader found in the Turbopack rules");
  return nextConfig;
}
