import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { packageTarballName } from "./config.mjs";
import { allowedEntriesFor, checkEntries, listTarball } from "./contents.mjs";
import { assertCoderDepsAreReleaseUrls, rewriteManifest } from "./manifest.mjs";

const run = promisify(execFile);

export async function buildPackagesWithoutMaps(repoRoot) {
  await run(
    "pnpm",
    [
      "turbo",
      "run",
      "build",
      "--filter=./packages/*",
      "--force",
      "--",
      "--sourceMap",
      "false",
      "--declarationMap",
      "false",
    ],
    { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 },
  );
}

export async function packPackage({ repoRoot, pkg, version, license, outDir }) {
  const work = await mkdtemp(path.join(tmpdir(), `pack-${pkg}-`));
  try {
    await run("pnpm", ["pack", "--pack-destination", work], {
      cwd: path.join(repoRoot, "packages", pkg),
    });
    const [packed] = (await readdir(work)).filter((f) => f.endsWith(".tgz"));
    if (!packed) throw new Error(`pnpm pack wrote no tarball for ${pkg}`);
    await run("tar", ["-xzf", path.join(work, packed), "-C", work]);
    const manifestPath = path.join(work, "package", "package.json");
    const manifest = rewriteManifest(JSON.parse(await readFile(manifestPath, "utf8")), {
      version,
      license,
    });
    assertCoderDepsAreReleaseUrls(manifest, version);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    if (license.text) await writeFile(path.join(work, "package", "LICENSE"), license.text);
    const out = path.join(outDir, packageTarballName(pkg, version));
    await run("tar", ["-czf", out, "-C", work, "package"]);
    const problems = checkEntries(await listTarball(out), allowedEntriesFor(manifest));
    if (problems.length) throw new Error(`${pkg}:\n  ${problems.join("\n  ")}`);
    return out;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
