import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PACKAGE_ALLOW } from "./config.mjs";

const run = promisify(execFile);
const TS_SOURCE = /\.(ts|tsx|mts|cts)$/;
const TS_DECLARATION = /\.d\.(ts|mts|cts)$/;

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
    if (entry.endsWith(".map")) {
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
  const { stdout } = await run("tar", ["-tzf", file]);
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\.\//, ""));
}

export async function readTarballEntry(file, entry) {
  if (!(await listTarball(file)).includes(entry)) return null;
  const { stdout } = await run("tar", ["-xzOf", file, entry], { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}
