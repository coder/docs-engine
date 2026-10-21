import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { LICENSE, PUBLISHED_PACKAGES, releaseTarballNames } from "./config.mjs";
import { licenseFor } from "./license.mjs";
import { buildPackagesForRelease, packPackage } from "./pack.mjs";
import { writeSha256Sums } from "./sums.mjs";
import { parseReleaseTag } from "./tag.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: "string" },
    out: { type: "string" },
    release: { type: "boolean", default: false },
    "allow-missing-gitleaks": { type: "boolean", default: false },
  },
});

if (positionals[0] !== "build" || !values.tag || !values.out) {
  console.error(
    "usage: cli.mjs build --tag vX.Y.Z --out <dir> [--release | --allow-missing-gitleaks]",
  );
  process.exit(2);
}
const allowMissingGitleaks = values["allow-missing-gitleaks"];
if (allowMissingGitleaks && (values.release || process.env.CI)) {
  console.error("--allow-missing-gitleaks is for local dry runs, not releases or CI");
  process.exit(2);
}
let license, version;
try {
  license = licenseFor({ release: values.release, configured: LICENSE });
  version = parseReleaseTag(values.tag);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const outDir = path.resolve(values.out);
await mkdir(outDir, { recursive: true });
if ((await readdir(outDir)).length) {
  console.error(`refusing to build: ${outDir} is not empty`);
  process.exit(1);
}
const secretScan = { required: !allowMissingGitleaks };
await buildPackagesForRelease(repoRoot);
for (const pkg of PUBLISHED_PACKAGES) {
  console.log(
    `packed ${path.basename(await packPackage({ repoRoot, pkg, version, license, outDir, secretScan }))}`,
  );
}
console.log(`wrote ${await writeSha256Sums(outDir, releaseTarballNames(version))}`);
