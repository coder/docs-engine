import { createSitemapRoute } from "@coder/docs-next";
import { canonicalSiteUrlForEnv } from "../../scripts/site-url.mjs";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";

// The canonical site, as the pages' canonical links name it; never a preview's own URL.
export const { GET } = createSitemapRoute({
  versions,
  source: sourceFor,
  siteUrl: canonicalSiteUrlForEnv(process.env),
});
export const dynamic = "force-static";
