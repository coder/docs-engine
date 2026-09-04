import { createMDX } from "fumadocs-mdx/next";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./scripts/single-version.mjs";

const withMDX = createMDX();

// The publisher builds one version under an optional base path (/beta-docs
// for the beta). Next writes the export as if at the root; scripts/archive-layout.mjs
// lays it out under the base path and puts this version's _next/ under the
// asset prefix so the router serves asset requests from this version's prefix.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const assetPrefix = single ? versionAssetPrefix(single, basePath) : basePath || undefined;

export default withMDX({
  // A static, serverless bundle: no live search route, no ISR. `next build`
  // sets NODE_ENV=production, so builds always export; `next dev` stays a
  // normal dev server.
  output: process.env.NODE_ENV === "production" ? "export" : undefined,
  trailingSlash: true,
  images: { unoptimized: true },
  ...(basePath ? { basePath } : {}),
  ...(assetPrefix ? { assetPrefix } : {}),
});
