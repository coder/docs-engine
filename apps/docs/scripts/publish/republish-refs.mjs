#!/usr/bin/env node
// The refs one republish-lines.yml run rebuilds, from the manifest on stdin.
// Dependency-free so it runs straight from a checkout.
const PUBLISHABLE = /^(main|release\/\d+\.\d+|v\d+\.\d+\.\d+)$/;

/**
 * Every line and `main` in the manifest's items, and every tag when `tags` is
 * on. A non-empty `only` (refs separated by spaces or commas) narrows that to
 * the listed refs, in the listed order; a listed ref the manifest does not
 * hold is left out, and one that is not a publishable ref name is refused.
 */
export function republishRefs(items, { tags = false, only = "" } = {}) {
  const all = [];
  for (const [key, value] of Object.entries(items)) {
    if (key.startsWith("line_")) all.push(`release/${value.id}`);
    else if (key === "dev_main") all.push("main");
    else if (tags && key.startsWith("tag_")) all.push(`v${value.id}`);
  }
  const wanted = only.split(/[\s,]+/).filter(Boolean);
  if (wanted.length === 0) return all;
  const bad = wanted.filter((ref) => !PUBLISHABLE.test(ref));
  if (bad.length > 0) throw new Error(`refs must be main, release/X.Y or vX.Y.Z: ${bad.join(" ")}`);
  return wanted.filter((ref) => all.includes(ref));
}

if (process.argv[1]?.endsWith("republish-refs.mjs")) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const refs = republishRefs(JSON.parse(input).items, {
    tags: process.env.WITH_TAGS === "true",
    only: process.env.ONLY ?? "",
  });
  process.stdout.write(JSON.stringify(refs));
}
