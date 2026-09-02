// Pure helper for lib/versions.ts, split out so it can be unit tested
// without importing the app's TypeScript module graph.

/**
 * Narrow the version list a Vercel preview deployment builds (DOCS-856).
 *
 * A preview exists to review the app, not to publish every historical
 * release, and each version is a full `next build` pass: cutting six passes
 * to two saves roughly 2.5-4.5 minutes per preview.
 * Production keeps the full list, and so does every non-Vercel (local, CI)
 * build, since `env.VERCEL_ENV` is only ever set by Vercel.
 * The DOCS-842 guard (`assertDeployHasCorpus`) is unaffected: a preview
 * still syncs the real corpus, just fewer versions of it.
 *
 * @template {{ latest?: boolean, channel?: string }} T
 * @param {T[]} versions - the full version list
 * @param {Record<string, string | undefined>} env - process.env
 * @returns {T[]} `versions` unchanged, except on preview: only the entries
 *   with `latest: true` or `channel: "development"`, in their original order
 */
export function scopeVersionsForEnv(versions, env) {
  if (env.VERCEL_ENV !== "preview") return versions;
  return versions.filter((version) => version.latest === true || version.channel === "development");
}
