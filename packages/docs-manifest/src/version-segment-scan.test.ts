import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const HELPER = "packages/docs-manifest/src/version-segment.ts";

// Ways a version segment has been built or recognised by hand in this repository.
const HAND_BUILT: RegExp[] = [
  /[`/]@v?\$\{/,
  /\$\{VERSION_SIGIL\}\$\{/,
  /=\s*["']@["']/,
  /["']@["']\s*\+|\+\s*["']@["']/,
  /startsWith\(\s*["']@["']\s*\)/,
  /\/v\$\{/,
];

// Forms no build emits, which a check has to spell out to probe for.
const ALLOWED: Array<{ file: string; text: string }> = [
  { file: "apps/docs/scripts/url-parity-helpers.mjs", text: "{ prefix: `@v${line.id}`" },
  { file: "apps/router/scripts/smoke.mjs", text: "[`/@${other.id}/`]" },
  { file: "apps/router/scripts/smoke.mjs", text: "[`/@${tag.id}/`]" },
];

const SOURCE = /\.(ts|tsx|mjs|js)$/;
const TEST = /\.(test|e2e)\.(ts|tsx|mjs|js)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", ".next", "out", ".source", ".stage", "content"]);

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(full));
    else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) files.push(full);
  }
  return files;
}

function handBuiltLines(file: string, text: string): string[] {
  return text
    .split("\n")
    .filter((line) => HAND_BUILT.some((pattern) => pattern.test(line)))
    .filter(
      (line) => !ALLOWED.some((allowed) => allowed.file === file && line.includes(allowed.text)),
    )
    .map((line) => `${file}: ${line.trim()}`);
}

test("the scan recognises every way a version segment was built by hand before the shared helper", () => {
  for (const line of [
    'const VERSION_SIGIL = "@";',
    'return `${VERSION_SIGIL}${version.id}`.split("/");',
    "return `@${latest.id}`;",
    'const prefix = line === mainline ? "" : `/@${line}`;',
    "pagePrefix: `${basePath}/@${plan.id}`,",
    'return first.startsWith("@") ? first : "";',
    "...(tag ? [`/@v${tag.id}/`] : []),",
    "...(other ? [`/v${other.id}/`] : []),",
  ]) {
    assert.equal(handBuiltLines("apps/x.mjs", line).length, 1, line);
  }
  for (const line of [
    "label: `v${id}`,",
    "`${MODEL}@${REVISION}`",
    'import x from "@coder/docs-ui";',
  ]) {
    assert.deepEqual(handBuiltLines("apps/x.mjs", line), [], line);
  }
});

test("no module outside the shared helper builds a version segment by hand", () => {
  const roots = ["packages", "apps"].flatMap((top) =>
    readdirSync(path.join(repoRoot, top), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(repoRoot, top, entry.name)),
  );
  const found = roots
    .flatMap(sourceFiles)
    .map((full) => path.relative(repoRoot, full).split(path.sep).join("/"))
    .filter((file) => file !== HELPER)
    .flatMap((file) => handBuiltLines(file, readFileSync(path.join(repoRoot, file), "utf8")));
  assert.deepEqual(found, [], "use versionSegment or versionUrlPrefix from @coder/docs-manifest");
});

test("every allowance still names a line that exists, so none outlives its reason", () => {
  for (const { file, text } of ALLOWED) {
    assert.ok(readFileSync(path.join(repoRoot, file), "utf8").includes(text), `${file}: ${text}`);
  }
});
