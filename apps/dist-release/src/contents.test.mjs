import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  allowedEntriesFor,
  checkEntries,
  checkEntryTypes,
  checkPackageEntries,
  extractTarball,
  findComments,
  findSourceMapReferences,
  listTarball,
  readTarballEntry,
} from "./contents.mjs";
import { tempDir } from "./temp-dir.mjs";

test("a clean package passes", () => {
  assert.deepEqual(
    checkPackageEntries("docs-ui", [
      "package/package.json",
      "package/LICENSE",
      "package/dist/",
      "package/dist/index.js",
      "package/dist/index.d.ts",
      "package/dist/server.d.mts",
      "package/dist/legacy.d.cts",
    ]),
    [],
  );
});

test("source maps and declaration maps fail", () => {
  const problems = checkPackageEntries("docs-ui", [
    "package/dist/index.js.map",
    "package/dist/index.d.ts.map",
  ]);
  assert.deepEqual(problems, [
    "source map: package/dist/index.js.map",
    "source map: package/dist/index.d.ts.map",
  ]);
});

test("a stray file outside the allowlist fails", () => {
  assert.deepEqual(checkPackageEntries("docs-ui", ["package/.env", "package/distractor.js"]), [
    "not in the allowlist: package/.env",
    "not in the allowlist: package/distractor.js",
  ]);
});

test("TypeScript source fails even inside an allowed directory", () => {
  assert.deepEqual(
    checkPackageEntries("docs-ui", [
      "package/dist/index.ts",
      "package/dist/button.tsx",
      "package/dist/server.mts",
      "package/dist/legacy.cts",
    ]),
    [
      "TypeScript source: package/dist/index.ts",
      "TypeScript source: package/dist/button.tsx",
      "TypeScript source: package/dist/server.mts",
      "TypeScript source: package/dist/legacy.cts",
    ],
  );
});

test("the allowlist comes from config, not from the package's files field", () => {
  assert.deepEqual(allowedEntriesFor("docs-config"), [
    "package/package.json",
    "package/README.md",
    "package/LICENSE",
    "package/dist/",
  ]);
  assert.deepEqual(
    checkPackageEntries("docs-ui", ["package/src/index.ts", "package/src/button.css"]),
    [
      "not in the allowlist: package/src/index.ts",
      "TypeScript source: package/src/index.ts",
      "not in the allowlist: package/src/button.css",
    ],
  );
  assert.deepEqual(
    checkPackageEntries("docs-theme", [
      "package/src/index.css",
      "package/src/brand.css",
      "package/src/coder-com-fonts.css",
      "package/assets/favicons/favicon-dark.svg",
      "package/src/tokens.ts",
    ]),
    ["not in the allowlist: package/src/tokens.ts", "TypeScript source: package/src/tokens.ts"],
  );
});

function tarballOf(files) {
  const dir = tempDir("contents-");
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  }
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  return file;
}

test("lists a real tarball", async () => {
  const file = tarballOf({ "package/package.json": "{}", "package/dist/index.js.map": "{}" });
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/dist/index.js.map"));
  assert.deepEqual(checkPackageEntries("docs-ui", entries), [
    "source map: package/dist/index.js.map",
  ]);
});

test("reads one entry back out of a tarball, or null when it is absent", async () => {
  const file = tarballOf({ "package/LICENSE": "Apache License\n" });
  assert.equal(await readTarballEntry(file, "package/LICENSE"), "Apache License\n");
  assert.equal(await readTarballEntry(file, "package/NOTICE"), null);
});

test("a symlink or hardlink entry fails, naming it", async () => {
  const dir = tempDir("contents-");
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  writeFileSync(path.join(dir, "package", "dist", "index.js"), "export {};\n");
  symlinkSync("/etc/hosts", path.join(dir, "package", "dist", "hosts.js"));
  linkSync(
    path.join(dir, "package", "dist", "index.js"),
    path.join(dir, "package", "dist", "hard.js"),
  );
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  const problems = await checkEntryTypes(file);
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.ok(problems.some((p) => p.includes("package/dist/hosts.js")));
  assert.ok(problems.some((p) => p.includes("package/dist/hard.js")));
  assert.deepEqual(await checkEntryTypes(tarballOf({ "package/dist/index.js": "" })), []);
});

test("a tarball with a symlink is refused before anything is extracted", async () => {
  const dir = tempDir("contents-");
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  writeFileSync(path.join(dir, "package", "dist", "index.js"), "export {};\n");
  symlinkSync("/etc/hosts", path.join(dir, "package", "dist", "hosts.js"));
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  const dest = tempDir("contents-out-");
  await assert.rejects(extractTarball(file, dest), /not a regular file or directory: .*hosts\.js/);
  assert.deepEqual(readdirSync(dest), []);
});

test("a tarball of regular files is extracted", async () => {
  const dest = tempDir("contents-out-");
  await extractTarball(tarballOf({ "package/dist/index.js": "" }), dest);
  assert.deepEqual(readdirSync(path.join(dest, "package", "dist")), ["index.js"]);
});

test("a sourceMappingURL comment fails even with no .map file beside it", async () => {
  const dir = tempDir("contents-");
  mkdirSync(path.join(dir, "dist", "nested"), { recursive: true });
  writeFileSync(path.join(dir, "dist", "index.js"), "export {};\n");
  writeFileSync(
    path.join(dir, "dist", "nested", "inline.js"),
    "export {};\n//# sourceMappingURL=data:application/json;base64,e30=\n",
  );
  writeFileSync(
    path.join(dir, "dist", "theme.css"),
    "a{}\n/*# sourceMappingURL=theme.css.map */\n",
  );
  assert.deepEqual((await findSourceMapReferences(dir)).sort(), [
    "source map reference: dist/nested/inline.js",
    "source map reference: dist/theme.css",
  ]);
});

test("checkEntries takes an explicit allowlist", () => {
  assert.deepEqual(checkEntries(["kit/app/page.tsx", "kit/x"], ["kit/app/"]), [
    "not in the allowlist: kit/x",
  ]);
});

test("a .. segment or an upper-case .map fails even under an allowed directory", () => {
  assert.deepEqual(
    checkPackageEntries("docs-ui", [
      "package/dist/../../../etc/x.js",
      "package/dist/..",
      "package/dist/a.js.MAP",
      "package/dist/a.d.ts.Map",
      "package/dist/b.TS",
    ]),
    [
      "path with a .. segment: package/dist/../../../etc/x.js",
      "path with a .. segment: package/dist/..",
      "source map: package/dist/a.js.MAP",
      "source map: package/dist/a.d.ts.Map",
      "TypeScript source: package/dist/b.TS",
    ],
  );
  assert.deepEqual(checkEntries(["kit/app/../../x"], ["kit/app/"]), [
    "path with a .. segment: kit/app/../../x",
  ]);
});

test("a comment in shipped JavaScript or a declaration fails, naming the file", async () => {
  const dir = tempDir("comments-");
  mkdirSync(path.join(dir, "dist", "nested"), { recursive: true });
  const files = {
    "dist/line.js": "export const a = 1; // why\n",
    "dist/block.mjs": "/* header */\nexport {};\n",
    "dist/nested/doc.d.ts": "/** The answer. */\nexport declare const a: number;\n",
    "dist/inner.cjs": "module.exports = f(/* x */ 1);\n",
    "dist/template.js": "export const t = `${a}`; // after a template\n",
    "dist/clean.js": "export const a = 1;\n",
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
  assert.deepEqual((await findComments(dir)).sort(), [
    "comment: dist/block.mjs",
    "comment: dist/inner.cjs",
    "comment: dist/line.js",
    "comment: dist/nested/doc.d.ts",
    "comment: dist/template.js",
  ]);
});

test("comment markers inside strings, templates and regular expressions are not comments", async () => {
  const dir = tempDir("comments-");
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.js"),
    [
      'export const url = "https://example.com/a";',
      "export const glob = '/* not a comment */';",
      "export const t = `${url}// still text /* and this */`;",
      "export const re = /a\\/\\/b/;",
      "export const re2 = /[/*]/;",
      "",
    ].join("\n"),
  );
  writeFileSync(path.join(dir, "dist", "index.d.ts"), 'export declare const url: "//x";\n');
  writeFileSync(path.join(dir, "README.md"), "<!-- kept: READMEs ship as written -->\n");
  writeFileSync(path.join(dir, "dist", "theme.css"), "/* CSS is not checked */\n");
  assert.deepEqual(await findComments(dir), []);
});
