import { feedbackEnabled } from "@coder/docs-config";

/** The page path the feedback server expects: leading and trailing slash, `/` for the root page. */
export function feedbackPagePath(slug: string[]): string {
  return slug.length === 0 ? "/" : `/${slug.join("/")}/`;
}

/** The URLs the feedback widgets use; undefined unless `DOCS_FEEDBACK` is on, so a default build carries no row, button or reserved slot. */
export function feedbackUrls(
  env: Record<string, string | undefined>,
  basePath: string,
): { versionsUrl: string; endpoint: string } | undefined {
  if (!feedbackEnabled(env)) return undefined;
  return { versionsUrl: `${basePath}/versions.json`, endpoint: `${basePath}/api/feedback` };
}
