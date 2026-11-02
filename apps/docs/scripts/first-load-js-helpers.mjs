// Pure helpers for first-load-js.mjs, split out so they can be unit tested
// without a build.

/**
 * Libraries that must never reach a page's first-load JavaScript, each with a
 * pattern that only its own bundled code matches. Zod's schemas carry a `_zod`
 * property and its classes are named `$ZodType` and `ZodError`; neither
 * survives minification as anything else.
 */
export const FORBIDDEN_FIRST_LOAD = [{ name: "zod", pattern: /\$ZodType|ZodError|\._zod\b/ }];

/**
 * The `src` of every external script a page loads up front.
 * @param {Document} doc
 */
export const firstLoadScripts = (doc) =>
  [...doc.querySelectorAll("script[src]")].map((script) => script.getAttribute("src") ?? "");

/**
 * The export-relative file a script `src` names. Only Next.js's own static
 * chunks are expected; anything else throws, so a script the check cannot read
 * fails it instead of passing unread.
 * @param {string} src
 */
export function chunkFile(src) {
  const pathname = new URL(src, "https://docs.invalid/").pathname;
  const at = pathname.indexOf("/_next/static/");
  if (at === -1 || !pathname.endsWith(".js")) {
    throw new Error(`first-load-js: unexpected script src ${JSON.stringify(src)}`);
  }
  return decodeURIComponent(pathname.slice(at + 1));
}

/**
 * The forbidden libraries a chunk's source contains.
 * @param {string} source
 */
export const forbiddenIn = (source) =>
  FORBIDDEN_FIRST_LOAD.filter(({ pattern }) => pattern.test(source)).map(({ name }) => name);
