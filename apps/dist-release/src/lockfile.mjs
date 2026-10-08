import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { releaseBaseUrl } from "./config.mjs";
import { serveDirectory } from "./serve.mjs";

const run = promisify(execFile);

export async function writeLocalPnpmfile(kitDir, releaseBase, localBase) {
  const hook = `module.exports = { hooks: { readPackage(pkg) {
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[field] || {})) {
      if (typeof spec === "string" && spec.startsWith(${JSON.stringify(releaseBase)})) {
        pkg[field][name] = ${JSON.stringify(localBase)} + spec.slice(${releaseBase.length});
      }
    }
  }
  return pkg;
} } };
`;
  await writeFile(path.join(kitDir, ".pnpmfile.cjs"), hook);
}

export function finalizeKitLockfile(text, { localBase, releaseBase }) {
  const out = text
    .split(localBase)
    .join(releaseBase)
    .split("\n")
    .filter((line) => !line.startsWith("pnpmfileChecksum:"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  if (out.includes("127.0.0.1"))
    throw new Error("finalized kit lockfile still references 127.0.0.1");
  return out;
}

export function resolvedVersions(lockfileText) {
  const versions = new Map();
  let inPackages = false;
  for (const line of lockfileText.split("\n")) {
    if (/^\S/.test(line)) inPackages = line === "packages:";
    const key = inPackages && /^  '?((?:@[^/@'\s]+\/)?[^@'\s]+)@([^'\s]+?)'?:$/.exec(line);
    if (!key) continue;
    if (!versions.has(key[1])) versions.set(key[1], new Set());
    versions.get(key[1]).add(key[2]);
  }
  return versions;
}

export function assertSubsetOfWorkspace(kitText, workspaceText, releaseBase) {
  const workspace = resolvedVersions(workspaceText);
  const kit = resolvedVersions(kitText);
  if (kit.size === 0) throw new Error("the kit lockfile has no packages to check");
  const problems = [];
  for (const [name, kitVersions] of kit) {
    const known = workspace.get(name) ?? new Set();
    const extra = [...kitVersions].filter(
      (v) => !known.has(v) && !(name.startsWith("@coder/") && v.startsWith(releaseBase)),
    );
    if (extra.length) {
      problems.push(
        `${name}: ${extra.join(", ")} (workspace has ${[...known].join(", ") || "none"})`,
      );
    }
  }
  if (problems.length) {
    throw new Error(`the kit resolves versions the workspace doesn't:\n  ${problems.join("\n  ")}`);
  }
}

const SEED_SECTIONS = ["lockfileVersion:", "settings:", "packages:", "snapshots:"];

// Keeps the workspace's resolutions but none of its importers, so pnpm prunes to the kit's.
export function seedLockfile(workspaceText) {
  let keep = false;
  return workspaceText
    .split("\n")
    .filter((line) => {
      if (/^\S/.test(line)) keep = SEED_SECTIONS.some((s) => line.startsWith(s));
      return keep || line === "";
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

export async function generateKitLockfile({ kitDir, assetsDir, version, workspaceLockfile }) {
  const releaseBase = releaseBaseUrl(version);
  const lockfile = path.join(kitDir, "pnpm-lock.yaml");
  const workspaceText = await readFile(workspaceLockfile, "utf8");
  // pnpm prefers versions already in the lockfile, so the kit reuses the workspace's resolutions.
  await writeFile(lockfile, seedLockfile(workspaceText));
  const server = await serveDirectory(assetsDir);
  try {
    await writeLocalPnpmfile(kitDir, releaseBase, server.url);
    await run("pnpm", ["install", "--lockfile-only", "--ignore-workspace"], {
      cwd: kitDir,
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    await server.close();
  }
  const local = await readFile(lockfile, "utf8");
  await rename(lockfile, path.join(kitDir, "pnpm-lock.local.yaml"));
  const finalized = finalizeKitLockfile(local, { localBase: server.url, releaseBase });
  assertSubsetOfWorkspace(finalized, workspaceText, releaseBase);
  await writeFile(lockfile, finalized);
}
