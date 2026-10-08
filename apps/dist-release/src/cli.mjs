import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { LICENSE, PUBLISHED_PACKAGES } from "./config.mjs";
import { assembleKit, packKit } from "./kit.mjs";
import { generateKitLockfile } from "./lockfile.mjs";
import { buildPackagesWithoutMaps, packPackage } from "./pack.mjs";
import { smokeTestKit } from "./smoke.mjs";
import { writeSha256Sums } from "./sums.mjs";
import { parseReleaseTag } from "./tag.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: "string" },
    out: { type: "string" },
    release: { type: "boolean", default: false },
  },
});

if (positionals[0] !== "build" || !values.tag || !values.out) {
  console.error("usage: cli.mjs build --tag vX.Y.Z --out <dir> [--release]");
  process.exit(2);
}
if (values.release && !LICENSE.spdx) {
  console.error("refusing to build a release: LICENSE.spdx in src/config.mjs is unset");
  process.exit(1);
}

const version = parseReleaseTag(values.tag);
const outDir = path.resolve(values.out);
await mkdir(outDir, { recursive: true });
await buildPackagesWithoutMaps(repoRoot);
for (const pkg of PUBLISHED_PACKAGES) {
  console.log(
    `packed ${path.basename(await packPackage({ repoRoot, pkg, version, license: LICENSE, outDir }))}`,
  );
}
const workDir = await mkdtemp(path.join(tmpdir(), "kit-"));
try {
  const kitDir = await assembleKit({ repoRoot, version, license: LICENSE, workDir });
  await generateKitLockfile({
    kitDir,
    assetsDir: outDir,
    version,
    workspaceLockfile: path.join(repoRoot, "pnpm-lock.yaml"),
  });
  await smokeTestKit({ kitDir, assetsDir: outDir, version });
  console.log(`packed ${path.basename(await packKit({ workDir, version, outDir }))}`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
console.log(`wrote ${await writeSha256Sums(outDir)}`);
