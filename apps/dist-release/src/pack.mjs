import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { PUBLISHED_PACKAGES, packageTarballName } from "./config.mjs";
import {
  checkEntryTypes,
  checkPackageEntries,
  extractTarball,
  findComments,
  findSourceMapReferences,
  listTarball,
  readTarballEntry,
} from "./contents.mjs";
import { assertReleaseDependencies, rewriteManifest } from "./manifest.mjs";
import { findSecrets } from "./secrets.mjs";

const run = promisify(execFile);

// tsc never deletes earlier output, so a renamed source or an earlier map build would ship.
export async function removePublishedDist(repoRoot) {
  for (const pkg of PUBLISHED_PACKAGES) {
    await rm(path.join(repoRoot, "packages", pkg, "dist"), { recursive: true, force: true });
  }
}

export async function buildPackagesForRelease(repoRoot) {
  await removePublishedDist(repoRoot);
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
      "--removeComments",
      "true",
    ],
    { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 },
  );
}

async function pnpmPack(cwd, destination) {
  await mkdir(destination, { recursive: true });
  await run("pnpm", ["pack", "--pack-destination", destination], { cwd });
  const [packed] = (await readdir(destination)).filter((f) => f.endsWith(".tgz"));
  if (!packed) throw new Error(`pnpm pack wrote no tarball for ${cwd}`);
  return path.join(destination, packed);
}

export async function checkTarball(pkg, file, { version, license }) {
  const problems = [
    ...checkPackageEntries(pkg, await listTarball(file)),
    ...(await checkEntryTypes(file)),
  ];
  if ((await readTarballEntry(file, "package/LICENSE")) !== license.text) {
    problems.push("package/LICENSE is not the configured license text");
  }
  const manifest = JSON.parse((await readTarballEntry(file, "package/package.json")) ?? "{}");
  if (manifest.private !== true) problems.push("package/package.json is not private");
  for (const [field, expected] of [
    ["version", version],
    ["license", license.spdx ?? "UNLICENSED"],
  ]) {
    if (manifest[field] !== expected) {
      problems.push(
        `package/package.json ${field} is ${JSON.stringify(manifest[field])}, not ${JSON.stringify(expected)}`,
      );
    }
  }
  try {
    assertReleaseDependencies(manifest, version);
  } catch (error) {
    problems.push(error.message);
  }
  return problems;
}

export async function packPackage({ repoRoot, pkg, version, license, outDir, secretScan = {} }) {
  if (!license.text?.trim()) throw new Error(`${pkg}: no license text to write as LICENSE`);
  const work = await mkdtemp(path.join(tmpdir(), `pack-${pkg}-`));
  try {
    const first = await pnpmPack(path.join(repoRoot, "packages", pkg), path.join(work, "first"));
    await extractTarball(first, work);
    const packageDir = path.join(work, "package");
    const manifestPath = path.join(packageDir, "package.json");
    const manifest = rewriteManifest(JSON.parse(await readFile(manifestPath, "utf8")), {
      version,
      license,
    });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(path.join(packageDir, "LICENSE"), license.text);
    // pnpm pack fixes owners, mtimes and entry order, so the same tool versions give the same bytes.
    const file = await pnpmPack(packageDir, path.join(work, "final"));
    const problems = [
      ...(await findSourceMapReferences(packageDir)),
      ...(await findComments(packageDir)),
      ...(await checkTarball(pkg, file, { version, license })),
    ];
    const fail = () => new Error(`${pkg}:\n  ${problems.join("\n  ")}`);
    if (problems.length) throw fail();
    // Scan what the tarball holds, not the directory it was packed from.
    const unpacked = path.join(work, "unpacked");
    await mkdir(unpacked);
    await extractTarball(file, unpacked);
    problems.push(...(await findSecrets(unpacked, secretScan)));
    if (problems.length) throw fail();
    const out = path.join(outDir, packageTarballName(pkg, version));
    await copyFile(file, out);
    return out;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
