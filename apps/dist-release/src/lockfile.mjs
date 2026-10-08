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

export async function generateKitLockfile({ kitDir, assetsDir, version }) {
  const releaseBase = releaseBaseUrl(version);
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
  const lockfile = path.join(kitDir, "pnpm-lock.yaml");
  const local = await readFile(lockfile, "utf8");
  await rename(lockfile, path.join(kitDir, "pnpm-lock.local.yaml"));
  await writeFile(lockfile, finalizeKitLockfile(local, { localBase: server.url, releaseBase }));
}
