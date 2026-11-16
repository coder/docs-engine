#!/usr/bin/env node
// The refs one republish-lines.yml run rebuilds, from the manifest on stdin.
import { assembleVersionsDocument, parseManifestItems } from "@coder/docs-manifest";

export const SCOPES = ["supported", "unsupported", "all"];

const inScope = (scope, support) =>
  scope === "all" || (scope === "supported") === (support !== "unsupported");

/**
 * The lines and `main` in `scope`, judged by the same support status
 * /versions.json shows: `supported` is `main`, the development line and every
 * line in the support matrix; `unsupported` is every other line. Tags are
 * added only when `tags` is on, by their line's status. `main` and the
 * mainline come first, then lines and tags newest first.
 */
export function republishRefs(items, { scope = "all", tags = false } = {}) {
  if (!SCOPES.includes(scope))
    throw new Error(`scope must be one of ${SCOPES.join(", ")}: ${scope}`);
  const manifest = parseManifestItems(items);
  const document = assembleVersionsDocument(manifest, new Date(0));
  const status = new Map(document.lines.map((line) => [line.id, line.support]));
  const refs = [];
  if (manifest.dev && inScope(scope, "development")) refs.push("main");
  const lines = document.lines
    .filter((line) => inScope(scope, line.support))
    .map((line) => line.id)
    // `toSorted` is stable, so the lines after the mainline keep
    // `assembleVersionsDocument`'s newest-first order; a change to that order
    // reorders the matrix too.
    .toSorted((a, b) => (a === manifest.mainline ? -1 : b === manifest.mainline ? 1 : 0));
  refs.push(...lines.map((id) => `release/${id}`));
  if (tags) {
    const chosen = document.tags.filter((tag) =>
      inScope(scope, status.get(tag.line) ?? "unsupported"),
    );
    refs.push(...chosen.map((tag) => `v${tag.id}`));
  }
  return refs;
}

if (process.argv[1]?.endsWith("republish-refs.mjs")) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const refs = republishRefs(JSON.parse(input).items, {
    scope: process.env.SCOPE ?? "all",
    tags: process.env.WITH_TAGS === "true",
  });
  process.stdout.write(JSON.stringify(refs));
}
