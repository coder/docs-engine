import { latestSource } from "@/lib/sources";
import { createDocsSearchRoute } from "@coder/docs-next";

// The static index covers the latest version only for now: the per-version
// search seam is undecided.
export const { GET, revalidate } = createDocsSearchRoute(latestSource);
