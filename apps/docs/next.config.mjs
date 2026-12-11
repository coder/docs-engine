import { fileURLToPath } from "node:url";
import { withoutOpenApiPlayground } from "@coder/docs-next/next-config";
import { withSentryConfig } from "@sentry/nextjs/config";
import { createMDX } from "fumadocs-mdx/next";
import { keyMdxLoaders, mdxPipelineDigest } from "./scripts/mdx-cache-key.mjs";
import { releaseSchedulePath } from "./scripts/sync-helpers.mjs";
import {
  normalizeBasePath,
  singleVersionFromEnv,
  stableBuildId,
  versionAssetPrefix,
} from "./scripts/single-version.mjs";
import { TRAILING_SLASH } from "./scripts/site-url.mjs";

// Vercel's build image sets NEXT_DEPLOYMENT_ID. When it is present, Next 16
// leaves the build id out of every navigation payload and expects a Next
// server to send the deployment id in a response header instead, which a
// Next-managed deployment does. Nothing here is a Next server: the export is
// served by a static deployment, by the router, and by the Blob archive, so
// that header never arrives, the client's build-id guard fails on every
// navigation, and each click becomes a full page load. Unsetting the variable
// before Next reads its config puts the build id back into the payloads and
// restores client-side navigation within a build; the skew-protection query
// on asset URLs goes with it, which changes nothing for a fully static site.
// Assigning undefined to process.env stores the string "undefined"; only delete unsets it.
delete process.env.NEXT_DEPLOYMENT_ID;

const withMDX = createMDX();

// The publisher builds one version under an optional base path (/beta-docs
// for the beta). Next writes the export as if at the root; scripts/archive-layout.mjs
// lays it out under the base path and puts this version's _next/ under the
// asset prefix so the router serves asset requests from this version's prefix.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const assetPrefix = single ? versionAssetPrefix(single, basePath) : basePath || undefined;

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const appDir = fileURLToPath(new URL(".", import.meta.url));

// Keys the Turbopack MDX loaders only; see mdx-cache-key.mjs for why webpack isn't covered.
const config = keyMdxLoaders(
  withMDX({
    // A static, serverless bundle: no live search route, no ISR. `next build`
    // sets NODE_ENV=production, so builds always export; `next dev` stays a
    // normal dev server.
    output: process.env.NODE_ENV === "production" ? "export" : undefined,
    trailingSlash: TRAILING_SLASH,
    // Prototype routes are *.prototype.tsx, so a publish compiles none of them.
    pageExtensions: [
      ...(process.env.DOCS_PUBLISH === "1" ? [] : ["prototype.tsx"]),
      "mdx",
      "md",
      "jsx",
      "js",
      "tsx",
      "ts",
    ],
    images: { unoptimized: true },
    generateBuildId: () => stableBuildId(process.env),
    // Build-memory headroom on an 8 GB machine; neither changes the export, and dev keeps its source maps.
    experimental: { turbopackSourceMaps: process.env.NODE_ENV !== "production", cpus: 1 },
    ...(basePath ? { basePath } : {}),
    ...(assetPrefix ? { assetPrefix } : {}),
    // Sentry's release and the site and version tags, read by instrumentation-client.ts.
    env: {
      ...(process.env.DOCS_ENGINE_SHA
        ? { NEXT_PUBLIC_SENTRY_RELEASE: process.env.DOCS_ENGINE_SHA }
        : {}),
      ...(process.env.DOCS_VERSION_ID
        ? { NEXT_PUBLIC_DOCS_VERSION_ID: process.env.DOCS_VERSION_ID }
        : {}),
      ...(basePath ? { NEXT_PUBLIC_DOCS_SITE: basePath.replace(/^\//, "") } : {}),
    },
  }),
  await mdxPipelineDigest(repoRoot, [releaseSchedulePath(appDir)]),
);

// Outermost, so its Turbopack rules for the instrumentation file land in the keyed config.
// Source maps stay off: uploading needs a token the untrusted-content build must not hold.
export default withSentryConfig(withoutOpenApiPlayground(config), {
  org: "coder-3d",
  project: "docs-engine",
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: true },
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
});
