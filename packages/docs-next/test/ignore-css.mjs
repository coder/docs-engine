// ESM loader hook: resolve `*.css` imports to an empty module.
//
// The smoke test imports the real building blocks, which pull in fumadocs-ui
// client components (e.g. ImageZoom) that import their stylesheet as a side
// effect. Node cannot load `.css` under node:test and errors with
// ERR_UNKNOWN_FILE_EXTENSION. The test never renders, so the styles are
// irrelevant; short-circuit them to an empty module. Kept as plain .mjs outside
// src/ so it is not part of the TypeScript build.
export async function load(url, context, nextLoad) {
  if (url.endsWith(".css")) {
    return { format: "module", source: "export default {};", shortCircuit: true };
  }
  return nextLoad(url, context);
}
