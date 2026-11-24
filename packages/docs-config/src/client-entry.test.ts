import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const srcDir = path.dirname(fileURLToPath(import.meta.url));

/** Every module `entry` reaches through static imports and re-exports, and every bare specifier. */
function importGraph(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".")) packages.add(fileName);
      else visit(path.resolve(path.dirname(file), fileName.replace(/\.js$/, ".ts")));
    }
  };
  visit(path.join(srcDir, entry));
  return { files: [...files].map((file) => path.relative(srcDir, file)), packages: [...packages] };
}

test("the client entry imports no package, so it never bundles zod", () => {
  const { files, packages } = importGraph("client.ts");
  assert.deepEqual(
    packages,
    [],
    `client.ts reaches ${packages.join(", ")} via ${files.join(", ")}`,
  );
});

test("the import-graph walk sees zod behind the package root", () => {
  assert.ok(importGraph("index.ts").packages.includes("zod"));
});

test("the package root imports no node: module, so a webpack build of client code can read it", () => {
  const { files, packages } = importGraph("index.ts");
  const builtins = packages.filter((name) => name.startsWith("node:"));
  assert.deepEqual(builtins, [], `index.ts reaches ${builtins.join(", ")} via ${files.join(", ")}`);
});
