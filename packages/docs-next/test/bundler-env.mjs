// ESM loader hook: give fumadocs' modules the `import.meta.env.BASE_URL` that
// Next's bundler inlines on the site (`"/docs/"` in production), so anything of
// theirs that prefixes it behaves here as it does in the browser. Set
// DOCS_NEXT_TEST_BASE_URL="/" to run a test as a root-served build, such as a
// preview or the offline export.
const FUMADOCS = /\/node_modules\/fumadocs-(?:ui|core)\/dist\/.+\.js$/;
const BASE_URL = process.env.DOCS_NEXT_TEST_BASE_URL ?? "/docs/";

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (result.format !== "module" || result.source === undefined || !FUMADOCS.test(url))
    return result;
  const env = `import.meta.env = { BASE_URL: ${JSON.stringify(BASE_URL)} };\n`;
  return { ...result, source: env + String(result.source) };
}
