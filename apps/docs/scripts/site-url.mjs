// Pure helper for app/[[...slug]]/page.tsx, split out so it can be unit tested
// without importing the app's TypeScript module graph.

/**
 * The public site serves every page without a trailing slash. coder.com
 * (coder/coder-site#135) redirects the slash form and the router never
 * redirects, so Next's `trailingSlash` and every link the engine builds itself
 * read this one value.
 */
export const TRAILING_SLASH = false;

/**
 * The public origin plus base path the pages being built are served under, as
 * `og:url` names them.
 *
 * A Vercel preview builds and serves the same export at its own deployment
 * URL, so a preview page names itself rather than the production site it is
 * not. Production builds keep `DOCS_SITE_URL`, and so does every non-Vercel
 * build (a local run, the publisher workflow), since `VERCEL_ENV` is only ever
 * set by Vercel.
 *
 * @param {Record<string, string | undefined>} env - process.env
 * @param {string} [basePath] - normalized base path, e.g. `/beta-docs`
 * @returns {string | undefined} an origin plus base path with no trailing
 *   slash, or undefined when the build cannot know where it is served
 */
export function siteUrlForEnv(env, basePath = "") {
  if (env.VERCEL_ENV === "preview" && env.VERCEL_URL) {
    return `https://${env.VERCEL_URL}${basePath}`;
  }
  return canonicalSiteUrlForEnv(env);
}

/**
 * The public site the pages' canonical links and the sitemap name, whatever
 * deployment is serving them: a preview is a copy of the public site, so its
 * canonical names the public one. Unlike `siteUrlForEnv`, it ignores
 * `VERCEL_URL`.
 *
 * @param {Record<string, string | undefined>} env - process.env
 * @returns {string | undefined} undefined when the build knows no public site
 */
export function canonicalSiteUrlForEnv(env) {
  return env.DOCS_SITE_URL || undefined;
}
