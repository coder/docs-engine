import { createDocsSearchRoute } from "@coder/docs-next";
import { latestSource } from "@/lib/sources";

// The static index covers the latest version only for now: the per-version
// search seam is undecided (refer to DOCS-772).
export const { GET, revalidate } = createDocsSearchRoute(latestSource);
