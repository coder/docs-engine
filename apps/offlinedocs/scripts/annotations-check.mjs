// Verifies the offline export ships the annotation contract: the fixture's
// premium block renders labelled with the page's own `premium_callout`
// override, its experimental block renders labelled with the flag's display
// name, and no page anywhere in the export still carries a raw
// `data-cond`/`data-feature` marker. apps/docs asserts the same contract as
// part of its stitch-parity e2e (scripts/stitch-parity.e2e.mjs); this app has
// no e2e harness, so the check runs as its own post-build step, alongside
// csp:check.
//
// Requires a completed `next build` (out/ present).
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");

const outEntries = await readdir(outDir, { recursive: true, withFileTypes: true }).catch(
  (error) => {
    throw new Error(
      `annotations-check: ${outDir} is missing; run \`next build\` first (${error.message})`,
    );
  },
);
const htmlFiles = outEntries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .toSorted();

const violations = [];

// No page in the export may still carry the raw marker attribute: every
// data-cond/data-feature block must have compiled into an annotation
// component (or, for a flag the static context leaves off, been dropped
// entirely).
for (const file of htmlFiles) {
  const html = await readFile(file, "utf8");
  const rel = path.relative(appDir, file);
  const markers = html.match(/data-(cond|feature)=/g);
  if (markers) violations.push(`${rel}: still carries ${markers.length} raw marker occurrence(s)`);
}

const usersHtmlRel = path.join("admin", "users", "index.html");
const usersHtmlPath = path.join(outDir, usersHtmlRel);
const usersHtml = await readFile(usersHtmlPath, "utf8").catch((error) => {
  throw new Error(`annotations-check: ${usersHtmlPath} is missing (${error.message})`);
});

// The rendered annotation attributes appear exactly once each: the RSC
// flight payload Next.js embeds alongside the HTML represents a JSX prop as
// `"data-annotation":"premium"` (an object key/value pair), which does not
// match the HTML-attribute form `data-annotation="premium"` this asserts.
function assertCount(pattern, label, expected = 1) {
  const count = (usersHtml.match(pattern) ?? []).length;
  if (count !== expected) {
    violations.push(
      `${usersHtmlRel}: expected ${expected} occurrence(s) of ${label}, found ${count}`,
    );
  }
}

// The callout copy and the experimental label are plain text, so (unlike the
// attributes above) they also appear once more inside that same flight
// payload; assert presence, not an exact count.
function assertPresent(pattern, label) {
  if (!pattern.test(usersHtml)) {
    violations.push(`${usersHtmlRel}: missing ${label}`);
  }
}

assertCount(/data-annotation="premium"/g, 'data-annotation="premium"');
assertCount(/data-annotation="experimental"/g, 'data-annotation="experimental"');
assertPresent(
  /needs a <strong>Premium<\/strong> license/,
  "the fixture's premium_callout override text",
);
assertPresent(/Experimental: Fixture Flag/, 'the "Experimental: Fixture Flag" label');

// The offline export is served from the bundle root and carries no version
// prefix, so both links the engine injects must be the bare corpus paths. The
// feature-stages link is on the users page; the default premium callout (and
// the licensing link in it) renders on admin/index.html, the fixture page that
// sets no `premium_callout` override. The licensing link is Markdown, so it
// renders through the MDX `a` component and Next appends the export's trailing
// slash; the feature-stages link is a plain anchor inside ExperimentalNote and
// keeps the href verbatim. Both forms are accepted.
assertPresent(
  /href="\/install\/releases\/feature-stages\/?"/,
  "the unprefixed feature-stages link on the experimental block",
);

const adminHtmlRel = path.join("admin", "index.html");
const adminHtmlPath = path.join(outDir, adminHtmlRel);
const adminHtml = await readFile(adminHtmlPath, "utf8").catch((error) => {
  throw new Error(`annotations-check: ${adminHtmlPath} is missing (${error.message})`);
});
if (!/href="\/admin\/licensing\/?"/.test(adminHtml)) {
  violations.push(`${adminHtmlRel}: missing the unprefixed licensing link in the default callout`);
}

if (violations.length > 0) {
  console.error(`[annotations-check] ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log(
  `[annotations-check] ${htmlFiles.length} page(s) checked — the annotation contract holds, no raw data-cond/data-feature marker survives`,
);
