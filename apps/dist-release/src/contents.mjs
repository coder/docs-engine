import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import { PACKAGE_ALLOW } from "./config.mjs";

const run = promisify(execFile);
const TS_SOURCE = /\.(ts|tsx|mts|cts)$/i;
const TS_DECLARATION = /\.d\.(ts|mts|cts)$/i;
const LIST_BUFFER = 64 * 1024 * 1024;
const SCRIPT = /\.(js|mjs|cjs)$/i;

export function allowedEntriesFor(pkg) {
  return [
    "package/package.json",
    "package/README.md",
    "package/LICENSE",
    ...(PACKAGE_ALLOW[pkg] ?? PACKAGE_ALLOW.default).map((p) => `package/${p}`),
  ];
}

export function checkEntries(entries, allowed) {
  const problems = [];
  for (const entry of entries) {
    if (entry.split("/").includes("..")) {
      problems.push(`path with a .. segment: ${entry}`);
      continue;
    }
    if (entry.toLowerCase().endsWith(".map")) {
      problems.push(`source map: ${entry}`);
      continue;
    }
    if (entry.endsWith("/")) continue;
    const ok = allowed.some((a) => (a.endsWith("/") ? entry.startsWith(a) : entry === a));
    if (!ok) problems.push(`not in the allowlist: ${entry}`);
  }
  return problems;
}

export function checkPackageEntries(pkg, entries) {
  const problems = [];
  for (const entry of entries) {
    problems.push(...checkEntries([entry], allowedEntriesFor(pkg)));
    if (TS_SOURCE.test(entry) && !TS_DECLARATION.test(entry)) {
      problems.push(`TypeScript source: ${entry}`);
    }
  }
  return problems;
}

export async function listTarball(file) {
  const { stdout } = await run("tar", ["-tzf", file], { maxBuffer: LIST_BUFFER });
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\.\//, ""));
}

// Both GNU tar and bsdtar print the entry type as the first character of a verbose line.
export async function checkEntryTypes(file) {
  const { stdout } = await run("tar", ["-tvzf", file], { maxBuffer: LIST_BUFFER });
  return stdout
    .split("\n")
    .filter((line) => line && line[0] !== "-" && line[0] !== "d")
    .map((line) => `not a regular file or directory: ${line}`);
}

export async function extractTarball(file, dest) {
  const problems = await checkEntryTypes(file);
  if (problems.length) throw new Error(`${file}:\n  ${problems.join("\n  ")}`);
  await run("tar", ["-xzf", file, "-C", dest]);
}

export async function findSourceMapReferences(dir) {
  const problems = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if ((await readFile(file)).includes("sourceMappingURL=")) {
      problems.push(`source map reference: ${path.relative(dir, file)}`);
    }
  }
  return problems;
}

// Parsed rather than matched, so `//` or `/*` inside a string, template or regex is not a comment.
export function hasComment(name, text) {
  const kind = TS_DECLARATION.test(name) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false, kind);
  const visit = (node) => {
    if (ts.isJSDoc(node)) return true;
    const children = node.getChildren(source);
    if (!children.length) {
      // A comment on the previous token's line is "trailing" to TypeScript, so check both.
      return Boolean(
        ts.getTrailingCommentRanges(text, node.pos)?.length ||
        ts.getLeadingCommentRanges(text, node.pos)?.length,
      );
    }
    return children.some(visit);
  };
  return visit(source);
}

export async function findComments(dir) {
  const problems = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !(SCRIPT.test(entry.name) || TS_DECLARATION.test(entry.name))) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (hasComment(entry.name, await readFile(file, "utf8"))) {
      problems.push(`comment: ${path.relative(dir, file)}`);
    }
  }
  return problems;
}

export async function readTarballEntry(file, entry) {
  if (!(await listTarball(file)).includes(entry)) return null;
  const { stdout } = await run("tar", ["-xzOf", file, entry], { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}
