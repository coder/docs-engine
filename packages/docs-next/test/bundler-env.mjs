// ESM loader hook: give fumadocs' modules the `import.meta.env.BASE_URL` that
// Next's bundler inlines on the site (`"/docs/"` in production), so anything of
// theirs that prefixes it behaves here as it does in the browser. The value
// matches the base path the component tests put the page under.
const FUMADOCS = /\/node_modules\/fumadocs-(?:ui|core)\/dist\/.+\.js$/;
const BASE_URL = "/beta-docs/";

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (result.format !== "module" || result.source === undefined || !FUMADOCS.test(url))
    return result;
  const env = `import.meta.env = { BASE_URL: ${JSON.stringify(BASE_URL)} };\n`;
  return { ...result, source: env + String(result.source) };
}
