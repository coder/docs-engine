import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Why the order matters is in the comment in lib/sources.ts.
test("lib/sources.ts imports the generated collections after every package", () => {
  const file = new URL("../lib/sources.ts", import.meta.url);
  const sourceFile = ts.createSourceFile(
    file.pathname,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
  );
  const specifiers = sourceFile.statements
    .filter(ts.isImportDeclaration)
    .map((declaration) => declaration.moduleSpecifier)
    .filter(ts.isStringLiteral)
    .map((specifier) => specifier.text);

  const generated = specifiers.findIndex(
    (s) => s.startsWith("@/.source/") || s.startsWith("@/.generated/"),
  );
  assert.notEqual(generated, -1, `no generated collection import in ${specifiers.join(", ")}`);
  const isPackage = (s) => !s.startsWith(".") && !s.startsWith("@/");
  assert.ok(specifiers.some(isPackage), "no package import to order against");
  const late = specifiers.slice(generated).filter(isPackage);
  assert.deepEqual(late, [], `package imports after ${specifiers[generated]}`);
});
