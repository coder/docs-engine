import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export function allowedEntriesFor(manifest) {
  const allowed = ["package/package.json", "package/README.md", "package/LICENSE"];
  for (const f of manifest.files ?? []) {
    const entry = `package/${f.replace(/^\.\//, "")}`;
    allowed.push(
      entry.includes(".") && !entry.endsWith("/") ? entry : `${entry.replace(/\/$/, "")}/`,
    );
  }
  return allowed;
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

export async function listTarball(file) {
  const { stdout } = await run("tar", ["-tzf", file]);
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\.\//, ""));
}
